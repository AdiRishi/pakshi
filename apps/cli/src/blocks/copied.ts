import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { NotReadable } from "./errors.ts";

const file = "pakshi.blocks.json";

export interface CopiedFile {
  /** Its name in the package. */
  readonly from: string;
  /**
   * The text that the package had. With it, an update tells what the site changed from what is new,
   * between any two versions, and nobody has to keep the old ones.
   */
  readonly original: string;
}
/** What a site has copied so far. */
export interface Copied {
  readonly blocks: readonly string[];
  /** By the path in the site. Whoever moves a file writes its new path into pakshi.blocks.json. */
  readonly files: ReadonlyMap<string, CopiedFile>;
}

const Written = Schema.fromJsonString(
  Schema.Struct({
    blocks: Schema.Array(Schema.String),
    files: Schema.Record(
      Schema.String,
      // It is compressed, because nobody should find the same code twice when they search the site.
      Schema.Struct({ from: Schema.String, original: Schema.String }),
    ),
  }),
);
const pack = (text: string) => brotliCompressSync(text).toString("base64");
const unpack = (packed: string) => brotliDecompressSync(Buffer.from(packed, "base64")).toString();

const none: Copied = { blocks: [], files: new Map() };

export const readCopied = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(file))) return none;
  const { blocks, files } = yield* fs
    .readFileString(file)
    .pipe(Effect.flatMap(Schema.decodeEffect(Written)));
  return yield* Effect.try((): Copied => ({
    blocks,
    files: new Map(
      Object.entries(files).map(([path, { from, original }]) => [
        path,
        { from, original: unpack(original) },
      ]),
    ),
  }));
}).pipe(Effect.mapError(() => new NotReadable({ file })));

export const saveCopied = Effect.fnUntraced(function* ({ blocks, files }: Copied) {
  const fs = yield* FileSystem.FileSystem;
  const written = [...files]
    .toSorted(([one], [other]) => (one < other ? -1 : 1))
    .map(([path, { from, original }]) => [path, { from, original: pack(original) }]);
  const all = { blocks: blocks.toSorted(), files: Object.fromEntries(written) };
  yield* fs.writeFileString(file, `${JSON.stringify(all, null, 2)}\n`);
});
