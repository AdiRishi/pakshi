import { basename, join, posix } from "node:path";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import type { Manifest } from "../project.ts";
import { NoStylesheet } from "./errors.ts";

const root = "src/routes/__root.tsx";

/** The same text with spaces in place of comments, so that a place in it stays the same. */
const withoutComments = (css: string) =>
  css.replaceAll(/\/\*[\s\S]*?\*\//gu, (comment) => " ".repeat(comment.length));
/** An address can have semicolons in it, such as those of Google Fonts. */
const inOneRule = String.raw`(?:url\([^)]*\)|[^;"']|"[^"]*"|'[^']*')*;`;
const imports = new RegExp(`@import${inOneRule}`, "gu");
const beforeImports = new RegExp(`@(?:import|charset)${inOneRule}`, "gu");

interface Stylesheet {
  readonly path: string;
  readonly text: string;
}
const bringsTailwind = ({ text }: Stylesheet) =>
  (withoutComments(text).match(imports) ?? []).some((one) => /["']tailwindcss["'/]/u.test(one));

/**
 * The stylesheet of the site: the one with Tailwind, or else the one that the root route links. With
 * Tailwind in it or in a package that it imports, the site's own classes have to win.
 */
export const findStylesheet = Effect.fnUntraced(function* (manifest: Manifest) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists("src"))) return yield* new NoStylesheet();
  const page = (yield* fs.exists(root)) ? yield* fs.readFileString(root) : "";
  const isLinked = (path: string) => page.includes(`${basename(path)}?url`);
  const paths = (yield* fs.readDirectory("src", { recursive: true }))
    .filter((name) => name.endsWith(".css"))
    .map((name) => join("src", name).replaceAll("\\", "/"))
    .toSorted(
      (one, other) => Number(isLinked(other)) - Number(isLinked(one)) || one.length - other.length,
    );
  const all = yield* Effect.forEach(paths, (path) =>
    Effect.map(fs.readFileString(path), (text): Stylesheet => ({ path, text })),
  );
  const withTailwind = all.find(bringsTailwind);
  const found = withTailwind ?? all[0];
  if (!found) return yield* new NoStylesheet();
  const packages = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
  const hasTailwind =
    withTailwind !== undefined || packages.some((name) => /^@?tailwindcss/u.test(name));
  return { ...found, hasTailwind };
});

/**
 * Imports the styles of blocks after the other imports, so before all rules of the site. In a site with
 * Tailwind they go below its own classes, and only fill in what it lacks.
 */
export const importStyles = Effect.fnUntraced(function* (
  { path, text, hasTailwind }: Effect.Success<ReturnType<typeof findStylesheet>>,
  styles: readonly string[],
) {
  const from = (style: string) => {
    const relative = posix.relative(posix.dirname(path), style);
    return relative.startsWith(".") ? relative : `./${relative}`;
  };
  const fresh = styles.map(from).filter((style) => !text.includes(`"${style}"`));
  if (!fresh.length) return;
  const plain = withoutComments(text);
  const [head = ""] = plain.split("{", 1);
  const last = [...head.matchAll(beforeImports)].at(-1);
  const at = last ? last.index + last[0].length : 0;
  const end = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = fresh.map(
    (style) => `@import "${style}"${hasTailwind ? " layer(components)" : ""};`,
  );
  const added = at ? end + lines.join(end) : lines.join(end) + end;
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(path, text.slice(0, at) + added + text.slice(at));
});
