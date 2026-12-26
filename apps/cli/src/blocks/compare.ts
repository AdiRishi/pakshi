import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { readCopied } from "./copied.ts";
import { missingFiles } from "./copy.ts";
import { PakshiIsOlder } from "./errors.ts";
import { isOlder, versionIn, withFirstLine, withoutFirstLine } from "./first-line.ts";
import { isMarked } from "./join.ts";
import { shippedBlocks } from "./shipped.ts";

/** What the site has copied, and the blocks of its installed package, which must not be older. */
export const readBlocks = Effect.gen(function* () {
  const copied = yield* readCopied;
  const shipped = yield* shippedBlocks;
  const { version: installed } = shipped;
  const needed = [...copied.files.values()]
    .map(({ original }) => versionIn(original) ?? "")
    .find((version) => isOlder(installed, version));
  if (needed !== undefined) return yield* new PakshiIsOlder({ installed, needed });
  return { copied, shipped };
});

const inLines = (text: string) => text.replaceAll("\r\n", "\n");

/** How each copied file of a site compares with the package that the site has now. */
export const compareBlocks = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { copied, shipped } = yield* readBlocks;
  const files = yield* Effect.forEach(
    [...copied.files],
    Effect.fnUntraced(function* ([path, { from, original }]) {
      const mine = (yield* fs.exists(path)) ? yield* fs.readFileString(path) : null;
      const text = shipped.files.get(from);
      const isNews = text !== undefined && text !== withoutFirstLine(original);
      const [here, recorded] = [mine && versionIn(mine), versionIn(original)];
      return {
        path,
        from,
        original,
        mine,
        today: isNews ? withFirstLine(from, text, shipped.version) : original,
        // Whoever deletes a file doesn't want it back.
        isNews: mine !== null && isNews,
        isChanged: mine !== null && inLines(mine) !== original,
        isMarked: mine !== null && isMarked(mine),
        /** A merge took a newer record than the file, so nothing would bring what lies between. */
        isBehind: Boolean(here && recorded) && isOlder(here ?? "", recorded ?? ""),
      };
    }),
  );
  return { copied, shipped, files, missing: missingFiles(copied.blocks, copied, shipped) };
});
