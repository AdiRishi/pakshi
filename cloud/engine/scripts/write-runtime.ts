import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { packRuntime } from "@repo/cloud-contract/runtime";
import { readFiles, runtimeBuildOf } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The command deploys the same Runtime into an owner's account, so a site runs alike in both. */
const inCommand = (path: string) => join(import.meta.dirname, "../node_modules/@pakshi/cli", path);
const Manifest = Schema.fromJsonString(Schema.Struct({ version: Schema.String }));
const folder = join(import.meta.dirname, "../dist/runtime");

/** Lays the Runtime beside the engine, which stores it for the projects. */
const write = Effect.gen(function* () {
  const read = (path: string) => Effect.promise(() => readFile(inCommand(path)));
  const { version } = yield* Schema.decodeEffect(Manifest)(String(yield* read("package.json")));
  const runtime = runtimeBuildOf(
    version,
    yield* read("dist/runtime-worker.js"),
    yield* readFiles(inCommand("dist/studio-files")),
  );
  const { about, files } = yield* packRuntime(runtime);
  yield* Effect.promise(async () => {
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "version.txt"), runtime.version);
    await writeFile(join(folder, "about.json"), about);
    await writeFile(join(folder, "files.json"), files);
  });
});

await Effect.runPromise(Effect.provide(write, NodeServices.layer));
