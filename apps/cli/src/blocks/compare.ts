import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { type Copied, readCopied } from "./copied.ts";
import { shippedBlocks } from "./shipped.ts";

const inLines = (text: string) => text.replaceAll("\r\n", "\n");

/** How each copied file of a site compares with the package that the site has now. */
export const compareBlocks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const copied: Copied = yield* readCopied;
  const shipped = yield* shippedBlocks;
  const files = yield* Effect.forEach(
    [...copied.files],
    Effect.fnUntraced(function* ([path, { from, original }]) {
      // Whoever deletes a file doesn't want it back.
      const mine = (yield* fs.exists(path)) ? yield* fs.readFileString(path) : null;
      const today = shipped.files.get(from) ?? original;
      return {
        path,
        from,
        original,
        mine,
        today,
        isNews: mine !== null && today !== original,
        isChanged: mine !== null && inLines(mine) !== original,
      };
    }),
  );
  /** What a block has gained since it was copied. */
  const known = new Set(files.map(({ from }) => from));
  const missing = new Set(
    copied.blocks
      .flatMap((name) => shipped.blocks.get(name)?.files ?? [])
      .filter((name) => !known.has(name)),
  );
  return { copied, shipped, files, missing: [...missing] };
});
