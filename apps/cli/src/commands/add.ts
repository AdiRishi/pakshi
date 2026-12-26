import * as Effect from "effect/Effect";

import { readCopied, saveCopied } from "../blocks/copied.ts";
import { copyFiles } from "../blocks/copy.ts";
import { UnknownBlock } from "../blocks/errors.ts";
import { shippedBlocks } from "../blocks/shipped.ts";
import { findStylesheet, importTokens } from "../blocks/stylesheet.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";

export const add = Effect.fnUntraced(function* ({
  blocks: names,
}: {
  readonly blocks: readonly string[];
}) {
  yield* readManifest;
  const { blocks, files: shipped } = yield* shippedBlocks;
  const copied = yield* readCopied;
  if (!names.length) {
    const all = [...blocks].map(([name, { says }]) => ({
      name,
      says,
      isHere: copied.blocks.includes(name),
    }));
    const lines = all.map(
      ({ name, says, isHere }) => `${name}: ${says}${isHere ? " You have it already." : ""}`,
    );
    return {
      text: `${lines.join("\n")}\n\nCopy one with \`npx pakshi add <block>\`.`,
      data: { blocks: all },
    } satisfies Answer;
  }

  const wanted = yield* Effect.forEach(names, (name) => {
    const block = blocks.get(name);
    return block
      ? Effect.succeed(block)
      : new UnknownBlock({ block: name, known: [...blocks.keys()] });
  });
  const stylesheet = yield* findStylesheet;
  const here = new Set([...copied.files.values()].map(({ from }) => from));
  const missing = [...new Set(wanted.flatMap(({ files }) => files))].filter(
    (name) => !here.has(name),
  );
  const added = yield* copyFiles(missing, shipped);
  yield* saveCopied({
    blocks: [...new Set([...copied.blocks, ...names])],
    files: new Map([...copied.files, ...added]),
  });
  yield* importTokens(stylesheet);
  const paths = added.map(([path]) => path);
  return {
    text: paths.length
      ? `Copied ${paths.join(", ")}. The files are yours, so change what you like. The props of a component say what it needs. The colours are in ${stylesheet.path}: give \`:root\` a \`--primary\` and a \`--background\`, unless it has them. Commit pakshi.blocks.json too. With it, \`npx pakshi update\` can join later corrections with your changes.`
      : `You have ${names.join(" and ")} already. \`npx pakshi update\` brings what is new.`,
    data: { files: paths, stylesheet: stylesheet.path },
  } satisfies Answer;
});
