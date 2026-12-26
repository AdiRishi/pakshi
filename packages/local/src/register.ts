import { existsSync } from "node:fs";
import { glob, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";

import type { SiteLook } from "@repo/definition";

import { textsOfRuntime } from "./bundled-runtime.ts";
import { readOwnSite } from "./own-site.ts";

export const generatedFile = "src/pakshi.gen.ts";

const registration = `declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
`;
const forSite = `// Pakshi writes this file, so that \`action\` and \`<Form>\` know your site. Don't edit it.
import type { site } from "./site";

${registration}`;

const findFiles = async (root: string, pattern: string) =>
  (await Array.fromAsync(glob(pattern, { cwd: join(root, "src") })))
    .map((file) => file.replaceAll("\\", "/"))
    .toSorted();
const isTest = /\.(?:test|spec|d)\.\w+$/u;
/** As TypeScript wants it: without the ending, or with the one that the file has in JavaScript. */
const importable = (file: string) => file.replace(/\.[jt]sx?$/u, "").replace(/\.mts$/u, ".mjs");

/**
 * An app can have a folder with this name that has nothing to do with Pakshi, and running a file of it
 * could do anything. Whoever adds a handler has `site` from `src/site.ts`, by a relative path or by an
 * alias of the app.
 */
async function hasHandlers(root: string, file: string) {
  if (isTest.test(file)) return false;
  const path = join(root, "src", file);
  const code = await readFile(path, "utf8");
  const imports = code.matchAll(
    /\bimport\s+(?:\w+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gu,
  );
  return imports.some(([, names = "", from = ""]) => {
    if (!/(?:^|,)\s*site\b/u.test(names)) return false;
    if (from.startsWith("."))
      return /^site(?:\.[jt]s)?$/u.test(relative(join(root, "src"), join(dirname(path), from)));
    return /\/site(?:\.[jt]s)?$/u.test(from);
  });
}

/** The same for texts: a file of the app's own has no name of a sentence of Pakshi in it. */
async function hasTexts(root: string, file: string) {
  const [ours, code] = await Promise.all([
    textsOfRuntime(),
    readFile(join(root, "src", file), "utf8"),
  ]);
  return Object.keys(ours).some((name) => code.includes(JSON.stringify(name)));
}

async function filterFiles(files: readonly string[], keep: (file: string) => Promise<boolean>) {
  const kept = await Promise.all(files.map(keep));
  return files.filter((_, at) => kept[at]);
}

/** The files in `src/texts` of an app that have sentences for Pakshi. */
export const textsOfApp = async (root: string) =>
  filterFiles(await findFiles(root, "texts/*.json"), (file) => hasTexts(root, file));

/** Text as Prettier and oxfmt write it, so that they leave the file alone. */
const quote = (text: string) =>
  text.includes('"') && !text.includes("'") ? `'${text}'` : JSON.stringify(text);
const nameOf = (name: string) => (/^[a-z_$][\w$]*$/iu.test(name) ? name : JSON.stringify(name));
const part = (name: string, values: readonly (readonly [string, string])[]) =>
  values.length
    ? [`${name}: {\n${values.map(([key, code]) => `    ${nameOf(key)}: ${code},\n`).join("")}  }`]
    : [];

/** Names everything of the site in plain imports, because an app can be bundled by something else than Vite. */
async function forApp(root: string, { look, hasServerFunctions }: App) {
  const [handlers, texts, { address }] = await Promise.all([
    findFiles(root, "handlers/**/*.{js,jsx,mjs,mts,ts,tsx}").then((files) =>
      filterFiles(files, (file) => hasHandlers(root, file)),
    ),
    textsOfApp(root),
    readOwnSite(root),
  ]);
  const imports = [
    ...handlers.map((file) => `import "./${importable(file)}";`),
    'import { site } from "./site";',
    ...texts.map((file, at) => `import text${at} from "./${file}";`),
  ];
  const parts = [
    "site",
    ...part(
      "texts",
      texts.map((file, at) => [basename(file, ".json"), `text${at}`]),
    ),
    ...part(
      "look",
      Object.entries(look).map(([name, value]) => [name, quote(value)]),
    ),
    ...(address === undefined ? [] : [`address: ${quote(address)}`]),
    ...(hasServerFunctions ? ["serverFunctions: process.env.TSS_SERVER_FN_BASE"] : []),
  ];
  return `/* eslint-disable */
// biome-ignore-all lint: Pakshi writes this file.
// biome-ignore-all format: Pakshi writes this file.
// Pakshi writes this file from src/site.ts, src/handlers and src/texts. Don't edit it, and commit it. A
// formatter should leave it out, because Pakshi would write it back.
import { joinApp } from "pakshi/app";

${imports.join("\n")}

export const { withPakshi, Workflows } = joinApp({
${parts.map((line) => `  ${line},\n`).join("")}});

${registration}`;
}

async function write(root: string, code: string) {
  const file = join(root, generatedFile);
  if ((await readFile(file, "utf8").catch(() => null)) !== code) await writeFile(file, code);
}

const hasSite = (root: string) => existsSync(join(root, "src/site.ts"));

/** Tells the types of `pakshi` which site this is. */
export async function registerSite(root: string) {
  if (hasSite(root)) await write(root, forSite);
}

interface App {
  readonly look: SiteLook;
  /** It is made with TanStack Start, which says while it is built where they are. */
  readonly hasServerFunctions: boolean;
}

/** The same in an app that has a Worker of its own, which imports `withPakshi` from the file. */
export async function registerApp(root: string, app: App) {
  if (hasSite(root)) await write(root, await forApp(root, app));
}

/** A test doesn't know what the site belongs to, so it leaves a file that is there. */
export async function registerForTest(root: string) {
  if (!existsSync(join(root, generatedFile))) await registerSite(root);
}
