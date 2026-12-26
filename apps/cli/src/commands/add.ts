import { hasSiteFile, isJoined } from "@repo/local";
import * as Effect from "effect/Effect";

import { readBlocks } from "../blocks/compare.ts";
import { saveCopied } from "../blocks/copied.ts";
import { copyFiles, missingFiles } from "../blocks/copy.ts";
import { UnknownBlock } from "../blocks/errors.ts";
import { findStylesheet, importStyles } from "../blocks/stylesheet.ts";
import { inApp } from "../existing-app.ts";
import type { Answer } from "../output.ts";
import { readManifest } from "../project.ts";
import { join } from "./join.ts";

export const add = Effect.fnUntraced(function* ({
  blocks: names,
}: {
  readonly blocks: readonly string[];
}) {
  if (
    !names.length &&
    !(yield* inApp(async (root) => hasSiteFile(root) && !(await isJoined(root))))
  )
    return yield* join;
  const manifest = yield* readManifest;
  const { copied, shipped } = yield* readBlocks;
  const { blocks } = shipped;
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

  const unknown = names.find((name) => !blocks.has(name));
  if (unknown !== undefined)
    return yield* new UnknownBlock({ block: unknown, known: [...blocks.keys()] });
  const missing = missingFiles(names, copied, shipped);
  if (!missing.length)
    return {
      text: `You have ${names.join(" and ")} already. \`npx pakshi update\` brings what is new.`,
      data: { files: [], stylesheet: null },
    } satisfies Answer;

  const stylesheet = yield* findStylesheet(manifest);
  const added = yield* copyFiles(missing, shipped);
  yield* saveCopied({
    blocks: [...new Set([...copied.blocks, ...names])],
    files: new Map([...copied.files, ...added]),
  });
  const paths = added.map(([path]) => path);
  const hasPages = names.includes("sign-in") || names.includes("account");
  yield* importStyles(
    stylesheet,
    paths.filter((path) => path.endsWith(".css")),
  );
  return {
    text: `Copied ${paths.join(", ")}. ${stylesheet.path} imports the styles. The files are yours, so change what you like. Import the parts into your pages, and the comments on their props say what each one needs.${hasPages ? ' Name your pages for them in src/site.ts, as in `pages: { signIn: "/welcome", account: "/you" }`.' : ""} Commit pakshi.blocks.json too. With it, \`npx pakshi update\` can join later corrections with your changes.`,
    data: { files: paths, stylesheet: stylesheet.path },
  } satisfies Answer;
});
