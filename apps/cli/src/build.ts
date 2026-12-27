import { readBuild } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";

export const buildDirectory = ".cloudflare/output/v1";

export class BuildFailed extends Schema.TaggedError<BuildFailed, { readonly brand: unique symbol }>(
  "@pakshi/cli/BuildFailed",
)("BuildFailed", {}) {
  override get message() {
    return "The site's `build` script failed, and its output above says why. Nothing was changed. Fix it and run the command again.";
  }
}

/** Runs the `build` script of the site's package.json. Its output goes to standard error. */
const runBuild = Effect.fnUntraced(function* (project: string | undefined) {
  const spawner = yield* ChildProcessSpawner;
  const code = yield* spawner.exitCode(
    ChildProcess.make(process.execPath, ["--run", "build"], {
      extendEnv: true,
      env: { PAKSHI_BUILD_PROJECT: project },
      stdin: "ignore",
      stdout: 2,
      stderr: "inherit",
    }),
  );
  if (code !== 0) return yield* new BuildFailed();
});

export const buildSite = Effect.fnUntraced(function* ({
  again,
  project,
}: {
  readonly again: boolean;
  readonly project?: string | undefined;
}) {
  if (again) yield* runBuild(project);
  return yield* readBuild(buildDirectory);
});

/** The last build, or a new one if there is none. */
export const findBuild = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* buildSite({ again: !(yield* fs.exists(buildDirectory)) });
});
