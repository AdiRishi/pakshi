import { existsSync } from "node:fs";
import { glob, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { SiteLook } from "@repo/definition";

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

/** Names everything of the site in plain imports, because an app can be bundled by something else than Vite. */
async function forApp(root: string, look: SiteLook) {
  const [handlers, texts, { address }] = await Promise.all([
    findFiles(root, "handlers/**/*.{js,jsx,mjs,mts,ts,tsx}"),
    findFiles(root, "texts/*.json"),
    readOwnSite(root),
  ]);
  const imports = [
    ...handlers
      .filter((file) => !isTest.test(file))
      .map((file) => `import "./${importable(file)}";`),
    ...texts.map((file, at) => `import text${at} from "./${file}";`),
    'import { site } from "./site";',
  ];
  const named = texts.map((file, at) => `${JSON.stringify(basename(file, ".json"))}: text${at}`);
  const parts = [
    "site",
    ...(named.length ? [`texts: { ${named.join(", ")} }`] : []),
    ...(Object.keys(look).length ? [`look: ${JSON.stringify(look)}`] : []),
    ...(address === undefined ? [] : [`address: ${JSON.stringify(address)}`]),
  ];
  return `// Pakshi writes this file from src/site.ts, src/handlers and src/texts. Don't edit it, and commit it.
import { joinApp } from "pakshi/app";

${imports.join("\n")}

export const { withPakshi, Workflows } = joinApp({
${parts.map((part) => `  ${part},\n`).join("")}});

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

/** The same in an app that has a Worker of its own, which imports `withPakshi` from the file. */
export async function registerApp(root: string, look: SiteLook) {
  if (hasSite(root)) await write(root, await forApp(root, look));
}

/** A test doesn't know what the site belongs to, so it leaves a file that is there. */
export async function registerForTest(root: string) {
  if (!existsSync(join(root, generatedFile))) await registerSite(root);
}
