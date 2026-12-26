import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { ESTree, Plugin } from "vite";

import { findFiles } from "./existing-app/find-files.ts";
import { parse, pathOf } from "./page-files.ts";

/** A component can import browser-only code. The Worker takes just two literals from the file. */
function menuEntry(path: string, code: string) {
  const { body } = parse(path, code, path);
  const entry = body.find((one) => one.type === "ExportDefaultDeclaration")?.declaration;
  const page = entry?.type === "TSSatisfiesExpression" ? entry.expression : entry;
  const missing = () =>
    new Error(
      `${path} needs a default export like { label: "Calendar", needs: "lessons.read", component } satisfies StudioPage. Write the label and permissions here as plain strings.`,
    );
  function text(node: ESTree.Node | null | undefined) {
    if (node?.type === "Literal" && typeof node.value === "string" && node.value.trim())
      return node.value;
    throw missing();
  }
  function property(node: ESTree.Node | undefined, key: string) {
    if (node?.type === "ObjectExpression")
      for (const part of node.properties)
        if (
          part.type === "Property" &&
          !part.computed &&
          part.key.type === "Identifier" &&
          part.key.name === key
        )
          return part.value;
    throw missing();
  }
  const label = property(page, "label");
  const needs = property(page, "needs");
  property(page, "component");
  return {
    label:
      label.type === "ObjectExpression"
        ? { en: text(property(label, "en")), fr: text(property(label, "fr")) }
        : text(label),
    needs:
      needs.type === "ArrayExpression" && needs.elements.length
        ? needs.elements.map(text)
        : text(needs),
  };
}

export const studioGlob =
  'import.meta.glob("/src/studio/*.tsx", { eager: true, import: "default", query: "?pakshi-studio" })';

export const studioMenu = (): Plugin => ({
  name: "pakshi:studio-menu",
  enforce: "pre",
  transform: {
    filter: { id: /\.tsx\?pakshi-studio/u },
    handler(code, id) {
      return { code: `export default ${JSON.stringify(menuEntry(pathOf(id), code))};`, map: null };
    },
  },
});

/** Existing apps can have other files in this folder, and can build without Vite. */
export async function pagesOfApp(root: string) {
  const entries: [string, ReturnType<typeof menuEntry>][] = [];
  for (const file of await findFiles(root, "studio/*.tsx")) {
    const code = await readFile(join(root, "src", file), "utf8");
    if (!/["']pakshi\/studio["']/u.test(code)) continue;
    entries.push([file, menuEntry(file, code)]);
  }
  return entries;
}
