import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { readFiles } from "./files.ts";
import { runtimeBuildOf } from "./runtime-build.ts";

const capabilities = Schema.fromJsonString(Schema.Struct({ enforcesStaffScope: Schema.Boolean }));

/** The CLI and Pakshi Cloud ship the same Worker and its declaration of support. */
export const readRuntimeBuild = Effect.fn("readRuntimeBuild")(function* (
  version: string,
  directory: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const code = yield* fs.readFile(path.join(directory, "runtime-worker.js"));
  const metadata = yield* fs.readFileString(path.join(directory, "runtime-capabilities.json"));
  const { enforcesStaffScope } = yield* Schema.decodeEffect(capabilities)(metadata);
  return runtimeBuildOf(
    version,
    { code, enforcesStaffScope },
    yield* readFiles(path.join(directory, "studio-files")),
  );
});
