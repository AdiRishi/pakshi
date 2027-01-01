import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { compareBlocks, describeBehind } from "../blocks/compare.ts";
import { type CopiedFile, saveCopied } from "../blocks/copied.ts";
import { copyFiles } from "../blocks/copy.ts";
import { StillMarked } from "../blocks/errors.ts";
import { join } from "../blocks/join.ts";
import { nothingCopied } from "../blocks/nothing-copied.ts";
import { findStylesheet, importStyles } from "../blocks/stylesheet.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

const places = (count: number) => (count === 1 ? "one place" : `${count} places`);

export const update = Effect.gen(function* () {
  const manifest = yield* readManifest;
  const { copied, shipped, files, missing } = yield* compareBlocks;
  if (!files.length) return nothingCopied;
  const marked = files.filter(({ isMarked }) => isMarked);
  if (marked.length) return yield* new StillMarked({ paths: marked.map(({ path }) => path) });

  const styles = missing.map(({ path }) => path).filter((path) => path.endsWith(".css"));
  const stylesheet = styles.length ? yield* findStylesheet(manifest) : null;
  const added = yield* copyFiles(missing, shipped);
  const fs = yield* FileSystem.FileSystem;
  const joined = yield* Effect.forEach(
    files.flatMap((file) =>
      file.mine !== null && file.isNews && !file.behind ? [{ ...file, mine: file.mine }] : [],
    ),
    Effect.fnUntraced(function* ({ path, from, mine, original, today, isChanged }) {
      const { text, clashes } = join({ mine, original, today });
      yield* fs.writeFileString(path, text);
      return { path, from, original: today, isChanged, clashes };
    }),
  );
  const now = joined.map(({ path, from, original }): readonly [string, CopiedFile] => [
    path,
    { from, original },
  ]);
  yield* saveCopied({ ...copied, files: new Map([...copied.files, ...now, ...added]) });
  if (stylesheet) yield* importStyles(stylesheet, styles);

  const lines = [
    ...added.map(([path]) => `${path}: new`),
    ...joined.map(({ path, isChanged, clashes }) => {
      if (clashes)
        return `${path}: you and Pakshi changed the same lines in ${places(clashes)}. Look for <<<<<<< and decide.`;
      return `${path}: ${isChanged ? "joined with your changes" : "updated"}`;
    }),
  ];
  const left = files.flatMap(({ path, behind }) => (behind ? [{ path, behind }] : []));
  const told = [
    ...(lines.length
      ? [`${lines.join("\n")}\n\nRead what changed with \`git diff\` before you commit.`]
      : []),
    ...left.map(({ path, behind }) => describeBehind(path, behind)),
  ];
  return {
    text:
      told.join("\n\n") ||
      "Your blocks have everything that this version of Pakshi has. Newer ones come with `npm install pakshi@latest`.",
    data: {
      behind: left.map(({ path }) => path),
      added: added.map(([path]) => path),
      updated: joined.map(({ path, clashes }) => ({ path, clashes })),
    },
  } satisfies Answer;
});
