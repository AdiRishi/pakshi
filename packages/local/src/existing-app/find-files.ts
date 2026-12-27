import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { ResolverFactory } from "oxc-resolver";
import { type Alias, parseSync } from "vite";

import { textsOfRuntime } from "../bundled-runtime.ts";

export const findFiles = async (root: string, pattern: string) =>
  (await Array.fromAsync(glob(pattern, { cwd: join(root, "src") })))
    .map((file) => file.replaceAll("\\", "/"))
    .toSorted();
const isTest = /\.(?:test|spec|d)\.\w+$/u;
const looksLikeHandler =
  /\.\s*(?:on\(\s*["'][a-z]+\.\w+["']|(?:job|action|report|webhook|workflow)\(\s*["'])/u;

export const appResolver = (alias: readonly Alias[] = []) =>
  new ResolverFactory({
    tsconfig: "auto",
    alias: Object.fromEntries(
      alias.flatMap(({ find, replacement }) =>
        typeof find === "string" ? [[find, [replacement]]] : [],
      ),
    ),
    conditionNames: ["workerd", "import"],
    extensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx"],
    extensionAlias: { ".js": [".js", ".ts"] },
  });

/** An app can have browser code in src/handlers. Only load files that import its Pakshi site. */
export async function handlersOfApp(root: string) {
  const files = await findFiles(root, "handlers/**/*.{js,jsx,mjs,mts,ts,tsx}");
  const site = join(root, "src/site.ts");
  const resolver = appResolver();
  const handlers: string[] = [];
  const leftOut: string[] = [];
  for (const file of files) {
    if (isTest.test(file)) continue;
    const path = join(root, "src", file);
    const code = await readFile(path, "utf8");
    const isSite = (from: string) => resolver.resolveFileSync(path, from).path === site;
    const { staticImports } = parseSync(path, code).module;
    const importsSite = staticImports.some(
      ({ entries, moduleRequest }) =>
        entries.some((entry) => !entry.isType) && isSite(moduleRequest.value),
    );
    if (importsSite) handlers.push(file);
    else if (
      looksLikeHandler.test(code) ||
      code.matchAll(/["']([^"'\s]*\/site(?:\.[jt]s)?)["']/gu).some(([, text = ""]) => isSite(text))
    )
      leftOut.push(`src/${file}`);
  }
  return { handlers, leftOut };
}

/** The same for texts: a file of the app's own has no name of a sentence of Pakshi in it. */
export async function textsOfApp(root: string) {
  const [files, ours] = await Promise.all([findFiles(root, "texts/*.json"), textsOfRuntime()]);
  const names = Object.keys(ours).map((name) => JSON.stringify(name));
  const hasSome = async (file: string) => {
    const code = await readFile(join(root, "src", file), "utf8");
    return names.some((name) => code.includes(name));
  };
  const kept = await Promise.all(files.map(hasSome));
  return files.filter((_, at) => kept[at]);
}

export const sayLeftOut = (files: readonly string[]) =>
  files.length
    ? `Pakshi doesn't load ${files.join(" and ")}, because nothing there imports the site from src/site.ts. If it has a handler for Pakshi, write import { site } from "../site" in it.`
    : null;
