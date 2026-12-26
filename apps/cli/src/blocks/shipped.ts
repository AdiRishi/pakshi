import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { NoBlocksShipped } from "./errors.ts";

/** What a block is for, and its files. Several blocks can have the same one. */
const Block = Schema.Struct({ says: Schema.String, files: Schema.Array(Schema.String) });
const read = <A>(path: string, schema: Schema.Codec<A, unknown>) =>
  FileSystem.FileSystem.use((fs) => fs.readFileString(path)).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
  );

/** The blocks in the site's own version of `pakshi`, whose hooks they call. */
export const shippedBlocks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* Effect.try(() =>
    dirname(createRequire(resolve("package.json")).resolve("pakshi")),
  );
  const { version } = yield* read(
    join(folder, "package.json"),
    Schema.Struct({ version: Schema.String }),
  );
  const listed = yield* read(
    join(folder, "blocks/blocks.json"),
    Schema.Record(Schema.String, Block),
  );
  const blocks = new Map(Object.entries(listed));
  const names = [...new Set([...blocks.values()].flatMap(({ files }) => files))];
  const texts = yield* Effect.forEach(names, (name) =>
    Effect.map(fs.readFileString(join(folder, "blocks", name)), (text) => [name, text] as const),
  );
  return { version, blocks, files: new Map(texts) };
}).pipe(Effect.mapError(() => new NoBlocksShipped()));
export type Shipped = Effect.Success<typeof shippedBlocks>;
