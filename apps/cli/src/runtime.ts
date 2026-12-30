import { fileURLToPath } from "node:url";

import { readRuntimeBuild } from "@repo/deploy";
import * as Effect from "effect/Effect";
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
export const readRuntime = readRuntimeBuild(
  version,
  fileURLToPath(new URL(".", import.meta.url)),
).pipe(Effect.mapError(() => new RuntimeMissing()));
