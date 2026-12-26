import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { NoBlocksShipped } from "./errors.ts";

/** What a block is for, and its files. Several blocks can have the same one. */
const Block = Schema.Struct({ says: Schema.String, files: Schema.Array(Schema.String) });
const readBlocks = Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Block)));

/** The blocks in the site's own version of `pakshi`, whose hooks they call. */
export const shippedBlocks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* Effect.try({
    try: () => join(dirname(createRequire(resolve("package.json")).resolve("pakshi")), "blocks"),
    catch: () => new NoBlocksShipped(),
  });
  const blocks = new Map(
    Object.entries(
      yield* fs.readFileString(join(folder, "blocks.json")).pipe(Effect.flatMap(readBlocks)),
    ),
  );
  const names = [...new Set([...blocks.values()].flatMap(({ files }) => files))];
  const texts = yield* Effect.forEach(names, (name) =>
    Effect.map(fs.readFileString(join(folder, name)), (text) => [name, text] as const),
  );
  return { blocks, files: new Map(texts) };
}).pipe(
  Effect.catchTags({
    PlatformError: () => new NoBlocksShipped(),
    SchemaError: () => new NoBlocksShipped(),
  }),
);
