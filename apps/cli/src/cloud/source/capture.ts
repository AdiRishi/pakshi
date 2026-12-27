import { lstat, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { packBuild, readBuild } from "@repo/deploy";
import { encodeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { deployKey } from "../site.ts";
import { git, plainGit, theirGit } from "./git.ts";
import { checkInputs } from "./inputs.ts";
import { branch, bundle, openRepository, problem, SourceRefused } from "./snapshot.ts";
import { staysHere } from "./stays-here.ts";

const megabyte = 1024 * 1024;
// Cloudflare Artifacts takes 32 MB and 64 MB, and says nothing that helps about more. What Git adds
// to the files counts as well.
const largestFile = 31;
const largestSource = 62;

const inMegabytes = (bytes: number) => Math.ceil(bytes / megabyte);

/** The files that make up the site, without those that never leave this computer. */
const listFiles = Effect.fnUntraced(function* (root: string, repository: string) {
  // The site can be inside of a larger repository, whose rules are in other folders.
  const isInTheirs = yield* theirGit(["-C", root, "rev-parse", "--is-inside-work-tree"]).pipe(
    Effect.map((answer) => answer.trim() === "true"),
    // Anything else could be a repository that Git doesn't trust, and its rules would be missing.
    Effect.catchIf(
      (error) => error._tag === "GitFailed" && error.said.includes("not a git repository"),
      () => Effect.succeed(false),
    ),
  );
  const isKey = Option.isSome(yield* deployKey);
  if (isKey && !isInTheirs)
    return yield* new SourceRefused({
      reason: "A deploy key can only save source from a Git checkout.",
    });
  const known = ["ls-files", "-z", "--cached"];
  const all = [...known, "--others", "--exclude-standard"];
  const listed = yield* isInTheirs
    ? // A CI has a fresh copy, so what Git doesn't know there comes from another step, such as a key.
      theirGit(["-C", root, ...(isKey ? known : all)])
    : git(["-C", root, `--git-dir=${repository}`, "--work-tree=.", ...all], { env: plainGit() });
  const paths = [...new Set(listed.split("\0"))].filter((path) => path && !staysHere(path));
  const found = yield* Effect.promise(() =>
    // A link counts as itself. One that Git still knows can be gone.
    Promise.all(
      paths.map((path) =>
        lstat(join(root, path)).then(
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
    return yield* new SourceRefused({
      reason:
        "Git finds no file of the site here. It ignores all of them, or this is a deploy key and nobody has committed them.",
    });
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

const capture = Effect.fnUntraced(function* (root: string) {
  const { run, repository, snapshot } = yield* openRepository;
  const files = yield* listFiles(root, repository);
  yield* checkFiles(files);
  const paths = new Set(files.map(({ path }) => path));
  yield* run(
    [`--work-tree=${root}`, "update-index", "--add", "-z", "--stdin"],
    [...paths].join("\0") + "\0",
  );
  const tree = (yield* run(["write-tree"])).trim();
  return { run, snapshot, tree, paths };
});

export async function captureSource(root: string, project: string) {
  const before = await Effect.runPromise(
    capture(root).pipe(
      Effect.map(({ tree }) => tree),
      Effect.scoped,
      Effect.result,
      Effect.provide(NodeServices.layer),
    ),
  );
  return async (output: string, inputs: ReadonlySet<string>) => {
    const file = join(output, bundle);
    await rm(file, { force: true });
    const finish = Effect.gen(function* () {
      const original = yield* Effect.fromResult(before);
      const { run, snapshot, tree, paths } = yield* capture(root);
      if (tree !== original)
        return yield* new SourceRefused({ reason: "The site's files changed during the build." });
      yield* checkInputs(root, paths, inputs);
      const site = yield* readBuild(output);
      const { build } = yield* encodeBuild(packBuild(site).manifest);
      const commit = yield* snapshot(tree, project, build);
      yield* run(["update-ref", branch, commit]);
      yield* run(["bundle", "create", file, branch]);
    });
    const result = await Effect.runPromise(
      finish.pipe(Effect.scoped, Effect.result, Effect.provide(NodeServices.layer)),
    );
    if (Result.isFailure(result)) await writeFile(join(output, problem), result.failure.message);
  };
}
