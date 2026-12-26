import { join, posix } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { NoTailwind } from "./errors.ts";

const tokens = "src/blocks/tokens.css";

/** The stylesheet of the site that brings in Tailwind. */
export const findStylesheet = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists("src"))) return yield* new NoTailwind();
  const names = (yield* fs.readDirectory("src", { recursive: true }))
    .filter((name) => name.endsWith(".css"))
    .toSorted((one, other) => one.length - other.length);
  for (const name of names) {
    const path = join("src", name).replaceAll("\\", "/");
    const text = yield* fs.readFileString(path);
    if (/@import\s+["']tailwindcss["'/]/u.test(text)) return { path, text };
  }
  return yield* new NoTailwind();
});

/**
 * Imports the names of the colours that blocks use, as the last line. There they fill in what the site
 * doesn't have, also after a `--color-*: initial`, and everything of the site comes before them.
 */
export const importTokens = Effect.fnUntraced(function* ({
  path,
  text,
}: Effect.Success<typeof findStylesheet>) {
  if (/@import\s+["'][^"']*blocks\/tokens\.css["']/u.test(text)) return;
  const from = posix.relative(posix.dirname(path), tokens);
  const line = `@import "${from.startsWith(".") ? from : `./${from}`}";`;
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(path, `${text.trimEnd()}\n\n${line}\n`);
});
