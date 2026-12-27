import { join } from "node:path";

import { textOfCommit } from "@repo/cloud-contract";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { git, plainGit } from "./git.ts";

export class SourceRefused extends Schema.TaggedError<
  SourceRefused,
  { readonly brand: unique symbol }
>("@pakshi/cli/SourceRefused")("SourceRefused", { reason: Schema.String }) {
  override get message() {
    return this.reason;
  }
}

export const bundle = "source.bundle";
export const problem = "source-problem.txt";
export const branch = "refs/heads/source";

// A repository of its own, so that the one of the site stays as it is.
export const openRepository = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const repository = yield* fs.makeTempDirectoryScoped({ prefix: "pakshi-source-" });
  const env = plainGit();
  yield* git(["init", "--bare", "--quiet", "--object-format=sha1", repository], { env });
  const run = (args: readonly string[], input = "") =>
    git([`--git-dir=${repository}`, ...args], { env, input });
  const writeCommit = (text: string) =>
    run(["hash-object", "-t", "commit", "-w", "--stdin"], text).pipe(Effect.map((id) => id.trim()));
  const snapshot = (tree: string, project: string, build: string) =>
    writeCommit(textOfCommit({ tree, parent: null, seconds: 0, message: `${project} ${build}` }));
  return { repository, run, snapshot, writeCommit, shallow: join(repository, "shallow") };
});
