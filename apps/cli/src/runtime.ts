import { fileURLToPath } from "node:url";

import { readFiles, runtimeBuildOf } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { version } from "../package.json" with { type: "json" };

export class RuntimeMissing extends Schema.TaggedError<
  RuntimeMissing,
  { readonly brand: unique symbol }
>("@pakshi/cli/RuntimeMissing")("RuntimeMissing", {}) {
  override get message() {
    return "This copy of @pakshi/cli has no Runtime in it. Nothing was changed. Install the package again.";
  }
}

/** The build of this package puts Pakshi's Runtime and Studio beside the code. */
export const readRuntime = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const beside = (name: string) => fileURLToPath(new URL(name, import.meta.url));
  const code = yield* fs.readFile(beside("./runtime-worker.js"));
  return runtimeBuildOf(version, code, yield* readFiles(beside("./studio-files")));
}).pipe(Effect.catchTag("PlatformError", () => new RuntimeMissing()));
