import { join, resolve } from "node:path";

import {
  commitMessageOf,
  matchesDestination,
  Refused,
  sourceAddress,
  textOfCommit,
} from "@repo/cloud-contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { buildDirectory } from "../../build.ts";
import { type CloudProject, explained } from "../site.ts";
import { git, gitWithLogin, theirGit } from "./git.ts";
import { branch, bundle, openRepository, problem, SourceRefused } from "./snapshot.ts";
import { staysHere } from "./stays-here.ts";

/** How often somebody else can be faster before this gives up. */
const mostTries = 5;

export const readSnapshot = Effect.fnUntraced(function* (
  { name, site, isKey }: CloudProject,
  build: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const file = resolve(buildDirectory, bundle);
  if (!(yield* fs.exists(file))) {
    const reason = yield* fs
      .readFileString(join(buildDirectory, problem))
      .pipe(
        Effect.orElseSucceed(
          () => "This build has no source snapshot. Run a new Vite build to save its source.",
        ),
      );
    return yield* new SourceRefused({ reason });
  }
  const repo = yield* openRepository;
  yield* repo.run([
    "-c",
    "fetch.fsckObjects=true",
    "fetch",
    "--quiet",
    "--no-tags",
    file,
    `${branch}:${branch}`,
  ]);
  const tree = (yield* repo.run(["rev-parse", `${branch}^{tree}`])).trim();
  const commit = (yield* repo.run(["rev-parse", branch])).trim();
  const paths = (yield* repo.run(["ls-tree", "--name-only", "-r", "-z", tree]))
    .split("\0")
    .filter(Boolean);
  if (!paths.includes("pakshi.json"))
    return yield* new SourceRefused({
      reason: "The source snapshot has no pakshi.json. Include it in Git and rebuild.",
    });
  const destination = yield* repo.run(["show", `${tree}:pakshi.json`]);
  if (!matchesDestination(destination, { site, name }))
    return yield* new Refused({
      reason: `The build's pakshi.json doesn't match this destination. Rebuild for ${name} on ${site} before uploading.`,
    });
  if ((yield* repo.snapshot(tree, name, build)) !== commit)
    return yield* new SourceRefused({
      reason: "The source snapshot belongs to a different project or build.",
    });
  const tracked = isKey
    ? new Set((yield* theirGit(["ls-files", "-z", "--cached"])).split("\0"))
    : null;
  if (paths.some((path) => staysHere(path) || (tracked && !tracked.has(path))))
    return yield* new SourceRefused({
      reason:
        "The snapshot includes local files. For a deploy key, build from files tracked by Git.",
    });
  return { ...repo, tree };
});

const save = Effect.fnUntraced(function* (
  { cloud, params, name, site, login }: CloudProject,
  build: string,
  { repository, shallow, tree, writeCommit }: Effect.Success<ReturnType<typeof readSnapshot>>,
) {
  const fs = yield* FileSystem.FileSystem;
  let { newest } = yield* cloud.source.open({ params });
  for (let tries = 1; ; tries += 1) {
    // Without its text, as for a commit that somebody pushed by hand, the history begins again.
    const parent =
      newest && (yield* writeCommit(newest.text)) === newest.commit ? newest.commit : null;
    if (
      parent &&
      newest?.text.startsWith(`tree ${tree}\n`) &&
      newest.text.endsWith(`\n\n${commitMessageOf(build)}\n`)
    )
      return parent;
    // Git then doesn't look for the files of the parent, which a deploy key can't read.
    if (parent !== null) yield* fs.writeFileString(shallow, `${parent}\n`);
    const seconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);
    const commit = yield* writeCommit(
      textOfCommit({ tree, parent, seconds, message: commitMessageOf(build) }),
    );
    const push = [
      "push",
      "--quiet",
      `--force-with-lease=refs/heads/main:${newest?.commit ?? ""}`,
      sourceAddress(site, name, "save"),
      `${commit}:refs/heads/main`,
    ];
    const failure = yield* git([`--git-dir=${repository}`, ...push], {
      env: gitWithLogin(login),
    }).pipe(
      Effect.as(null),
      Effect.catchTag("GitFailed", (error) => Effect.succeed(error)),
    );
    if (failure === null) return commit;
    const { newest: now } = yield* cloud.source.open({ params });
    // It arrived, and only the answer didn't.
    if (now?.commit === commit) return commit;
    if (now?.commit === newest?.commit || tries === mostTries) return yield* failure;
    newest = now;
  }
});

/** A preview can still open when the source save fails. */
export const saveSource = (
  project: CloudProject,
  build: string,
  snapshot: Effect.Success<ReturnType<typeof readSnapshot>>,
) =>
  save(project, build, snapshot).pipe(
    explained,
    Effect.map((commit) => ({ commit, problem: null })),
    Effect.timeoutOrElse({
      duration: "2 minutes",
      orElse: () => Effect.succeed({ commit: null, problem: "It took more than two minutes." }),
    }),
    Effect.catch(({ message }) => Effect.succeed({ commit: null, problem: message })),
  );
