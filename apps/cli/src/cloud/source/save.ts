import { lstat } from "node:fs/promises";
import { join } from "node:path";

import { sourceAddress } from "@repo/cloud-contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type { CloudProject } from "../site.ts";
import { git, GitFailed, gitWithLogin, plainGit, theirGit } from "./git.ts";
import { staysHere } from "./stays-here.ts";

class SourceRefused extends Schema.TaggedError<SourceRefused, { readonly brand: unique symbol }>(
  "@pakshi/cli/SourceRefused",
)("SourceRefused", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

const megabyte = 1024 * 1024;
// Cloudflare Artifacts takes 32 MB and 64 MB, and says nothing that helps about more. What Git adds
// to the files counts as well.
const largestFile = 31;
const largestSource = 62;

const inMegabytes = (bytes: number) => Math.ceil(bytes / megabyte);

/** The files of the folder that Git doesn't ignore, without those that never leave this computer. */
const listFiles = Effect.fnUntraced(function* (repository: string) {
  // The site can be inside of a larger repository, whose rules are in other folders.
  const isInTheirs = yield* git(["rev-parse", "--is-inside-work-tree"], { env: theirGit }).pipe(
    Effect.as(true),
    // Anything else could be a repository that Git doesn't trust, and its rules would be missing.
    Effect.catchIf(
      (error) => error._tag === "GitFailed" && error.said.includes("not a git repository"),
      () => Effect.succeed(false),
    ),
  );
  const listing = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"];
  const listed = yield* isInTheirs
    ? git(listing, { env: theirGit })
    : git([`--git-dir=${repository}`, "--work-tree=.", ...listing], { env: plainGit() });
  const paths = [...new Set(listed.split("\0"))].filter((path) => path && !staysHere(path));
  const found = yield* Effect.promise(() =>
    // A link counts as itself. One that Git still knows can be gone.
    Promise.all(
      paths.map((path) =>
        lstat(path).then(
          (is) => [{ path, is }],
          () => [],
        ),
      ),
    ),
  );
  return found.flat();
});

const checkFiles = Effect.fnUntraced(function* (
  files: Effect.Success<ReturnType<typeof listFiles>>,
) {
  if (!files.length)
    return yield* new SourceRefused({ reason: "Git ignores every file of this folder." });
  const inside = files.find(({ is }) => is.isDirectory());
  if (inside)
    return yield* new SourceRefused({
      reason: `${inside.path} is a Git repository of its own, and Pakshi Cloud can't take one inside of another.`,
    });
  const tooLarge = files.find(({ is }) => is.size > largestFile * megabyte);
  if (tooLarge)
    return yield* new SourceRefused({
      reason: `${tooLarge.path} has ${inMegabytes(tooLarge.is.size)} MB, and a file can have ${largestFile} MB. Put it into Studio, or let \`.gitignore\` name it.`,
    });
  const size = files.reduce((sum, { is }) => sum + is.size, 0);
  if (size > largestSource * megabyte)
    return yield* new SourceRefused({
      reason: `The files have ${inMegabytes(size)} MB together, and the source can have ${largestSource} MB. Put pictures and videos into Studio, or let \`.gitignore\` name them.`,
    });
});

/** How often somebody else can be faster before this gives up. */
const mostTries = 5;

const save = Effect.fnUntraced(function* (
  { cloud, params, name, site, login }: CloudProject,
  build: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const repository = yield* fs.makeTempDirectoryScoped({ prefix: "pakshi-source-" });
  const env = plainGit();
  yield* git(["init", "--bare", "--quiet", "--object-format=sha1", repository], { env });
  const files = yield* listFiles(repository);
  yield* checkFiles(files);
  // A repository of its own, so that the one of the site stays as it is.
  const inFolder = [`--git-dir=${repository}`, "--work-tree=."];
  yield* git([...inFolder, "update-index", "--add", "-z", "--stdin"], {
    env,
    input: files.map(({ path }) => `${path}\0`).join(""),
  });
  const tree = (yield* git([...inFolder, "write-tree"], { env })).trim();

  let { commit: parent } = yield* cloud.source.open({ params });
  for (let tries = 1; ; tries += 1) {
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const who = `Pakshi <deploy@pakshi.invalid> ${seconds} +0000`;
    const text = [
      `tree ${tree}`,
      ...(parent === null ? [] : [`parent ${parent}`]),
      `author ${who}`,
      `committer ${who}`,
      "",
      `Build ${build}\n`,
    ].join("\n");
    const written = ["hash-object", "-t", "commit", "-w", "--stdin"];
    const commit = (yield* git([...inFolder, ...written], { env, input: text })).trim();
    // Git then doesn't look for the parent, which a deploy key can't read.
    if (parent !== null) yield* fs.writeFileString(join(repository, "shallow"), `${commit}\n`);
    const push = [
      "push",
      "--quiet",
      `--force-with-lease=refs/heads/main:${parent ?? ""}`,
      sourceAddress(site, name, "save"),
      `${commit}:refs/heads/main`,
    ];
    const failure = yield* git([...inFolder, ...push], { env: gitWithLogin(login) }).pipe(
      Effect.as(null),
      Effect.catchIf(
        (error): error is GitFailed => error._tag === "GitFailed",
        (error) => Effect.succeed(error),
      ),
    );
    if (failure === null) return commit;
    const { commit: newest } = yield* cloud.source.open({ params });
    // It arrived, and only the answer didn't.
    if (newest === commit) return commit;
    if (newest === parent || tries === mostTries) return yield* failure;
    parent = newest;
  }
}, Effect.scoped);

/** Saves what a build was made from. The site goes online whatever happens here. */
export const saveSource = (project: CloudProject, build: string) =>
  save(project, build).pipe(
    Effect.map((commit) => ({ commit, problem: null })),
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.succeed({ commit: null, problem: "It took more than two minutes." }),
    }),
    Effect.catch(({ message }) => Effect.succeed({ commit: null, problem: message })),
  );
