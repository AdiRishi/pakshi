import { fileURLToPath } from "node:url";

import { runtimeBuildOf } from "@repo/deploy";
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

/** The build of this package puts Pakshi's Runtime beside the code. */
export const readRuntime = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const code = yield* fs
    .readFile(fileURLToPath(new URL("./runtime-worker.js", import.meta.url)))
    .pipe(Effect.mapError(() => new RuntimeMissing()));
  return runtimeBuildOf(version, code);
});
