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

interface Behind {
  readonly here: string;
  readonly recorded: string;
}

const inLines = (text: string) => text.replaceAll("\r\n", "\n");

/** An entry belongs to its file alone. With a whole file of entries from before, newer blocks would lose theirs. */
export const describeBehind = (path: string, { here, recorded }: Behind) =>
  `${path} is from pakshi ${here}, and its entry in pakshi.blocks.json is from ${recorded}, so a merge took only one of them. Find the commit that the file came from with \`git log -- ${path}\`, and show its entries with \`git show <commit>:pakshi.blocks.json\`. Under "files" in yours, replace only the entry "${path}" with the one from there, and leave the others. Then run \`npx pakshi update\`. If you kept the older text on purpose, write ${recorded} into its first line instead.`;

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
        /**
         * Both versions if the file is older than its record. A merge in Git took only one of them, and an
         * update would take what changed between the two for something that the site took out.
         */
        behind: here && recorded && isOlder(here, recorded) ? { here, recorded } : null,
      };
    }),
  );
  return { copied, shipped, files, missing: missingFiles(copied.blocks, copied, shipped) };
});
