// Puts the blocks into the package. Each one gets a stylesheet with Tailwind's rules for its classes, so
// that it looks the same in a site that has no Tailwind, or whose Tailwind lacks one of the names.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { parse } from "postcss";
import { compile } from "tailwindcss";

const source = "blocks";
const output = "dist/blocks";

interface Blocks {
  readonly [name: string]: { readonly says: string; readonly files: readonly string[] };
}
// SAFETY: It is in this repository, and the test of the blocks reads what comes out.
const blocks = JSON.parse(await readFile(join(source, "blocks.json"), "utf8")) as Blocks;

const theme = await readFile(
  createRequire(import.meta.url).resolve("tailwindcss/theme.css"),
  "utf8",
);
const names = await readFile(join(source, "names.css"), "utf8");

/** Only inside a block, because a site can have a class of its own with the same name. */
const inBlock = ":where([data-block], [data-block] *)";
const scoped = (selector: string) => {
  const [, element = "", pseudo = ""] = /^(.*?)(::[\w-]+(?:\([^)]*\))?)?$/su.exec(selector) ?? [];
  return element + inBlock + pseudo;
};

/** Tailwind's rules for the classes in these texts, without its reset and without names on `:root`. */
async function stylesFor(texts: readonly string[]) {
  const compiled = await compile(
    `@import "theme" theme(inline reference); ${names} @tailwind utilities;`,
    { base: ".", loadStylesheet: async (path, base) => ({ path, base, content: theme }) },
  );
  const strings = texts.flatMap((text) => text.match(/"[^"\n]*"|`[^`\n]*`/gu) ?? []);
  const words = new Set(strings.flatMap((text) => text.slice(1, -1).split(/\s+/u)));
  const styles = parse(compiled.build([...words]));
  styles.walkComments((comment) => void comment.remove());
  styles.walkRules((rule) => {
    if (!rule.selector.startsWith("*")) rule.selectors = rule.selectors.map(scoped);
  });
  // Tailwind counts on its reset for this, and the heights of the buttons are wrong without it.
  return `${inBlock} {\n  box-sizing: border-box;\n}\n${styles.toString().trim()}`;
}

const about = (name: string) => `/*
 * What the classes in ${name}.tsx mean. A site with Tailwind has most of them already, and its own win.
 * A site without Tailwind changes the look of the block here.
 */`;

await mkdir(output, { recursive: true });
const shipped = await Promise.all(
  Object.entries(blocks).map(async ([name, { says, files }]) => {
    const texts = await Promise.all(files.map((file) => readFile(join(source, file), "utf8")));
    const styles = `${name}.css`;
    await writeFile(join(output, styles), `${about(name)}\n${await stylesFor(texts)}\n`);
    await Promise.all(files.map((file) => copyFile(join(source, file), join(output, file))));
    return [name, { says, files: [...files, styles] }] as const;
  }),
);
await writeFile(join(output, "blocks.json"), JSON.stringify(Object.fromEntries(shipped)));
