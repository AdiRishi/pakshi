import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { SiteLook } from "@repo/definition";

import { handlersOfApp, textsOfApp } from "./existing-app/find-files.ts";
import { readOwnSite } from "./own-site.ts";
import { hasSiteFile } from "./site-files.ts";
import { pagesOfApp } from "./studio-menu.ts";

export const generatedFile = "src/pakshi.gen.ts";

const registration = `declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
`;
const siteHeader = `// Pakshi writes this file, so that \`action\` and \`<Form>\` know your site. Don't edit it.`;
const forSite = `${siteHeader}
import type { site } from "./site";

${registration}`;

const appHeader = `/* eslint-disable */
// biome-ignore-all lint: Pakshi writes this file.
// biome-ignore-all format: Pakshi writes this file.
// Pakshi writes this file from src/site.ts, src/handlers and src/texts. Don't edit it, and commit it. A
// formatter should leave it out, because Pakshi would write it back.`;

/** As TypeScript wants it: without the ending, or with the one that the file has in JavaScript. */
const importable = (file: string) => file.replace(/\.[jt]sx?$/u, "").replace(/\.mts$/u, ".mjs");

/** Text as Prettier and oxfmt write it, so that they leave the file alone. */
const quote = (text: string) =>
  text.includes('"') && !text.includes("'") ? `'${text}'` : JSON.stringify(text);
const nameOf = (name: string) => (/^[a-z_$][\w$]*$/iu.test(name) ? name : JSON.stringify(name));
const part = (name: string, values: readonly (readonly [string, string])[]) =>
  values.length
    ? [`${name}: {\n${values.map(([key, code]) => `    ${nameOf(key)}: ${code},\n`).join("")}  }`]
    : [];

/** Names everything of the site in plain imports, because an app can be bundled by something else than Vite. */
export async function appWrapper(
  root: string,
  { look, hasServerFunctions }: App,
  handlers: readonly string[],
) {
  const [texts, { address }, studio] = await Promise.all([
    textsOfApp(root),
    readOwnSite(root),
    pagesOfApp(root),
  ]);
  const imports = [
    ...handlers.map((file) => `import "./${importable(file)}";`),
    'import { site } from "./site";',
    ...texts.map((file, at) => `import text${at} from "./${file}";`),
  ];
  const parts = [
    "site",
    ...part(
      "studio",
      studio.map(([file, entry]) => [file, JSON.stringify(entry)]),
    ),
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
  return `${appHeader}
import { joinApp } from "pakshi/app";

${imports.join("\n")}

export const { withPakshi, Workflows } = joinApp({
${parts.map((line) => `  ${line},\n`).join("")}});

${registration}`;
}

export interface Generated {
  readonly file: typeof generatedFile;
  readonly status: "created" | "refreshed" | "unchanged";
}

export async function readRegistration(root: string) {
  const file = join(root, generatedFile);
  const code = existsSync(file) ? await readFile(file, "utf8") : null;
  const text = code?.replaceAll("\r\n", "\n");
  const conflict =
    text !== undefined && !text.startsWith(siteHeader) && !text.startsWith(appHeader)
      ? `Pakshi can't identify ${generatedFile} as a generated file. Move it before Pakshi writes a new one.`
      : null;
  return { code, conflict };
}

async function write(root: string, code: string): Promise<Generated> {
  const { code: before, conflict } = await readRegistration(root);
  if (conflict) throw new Error(conflict);
  if (before === code) return { file: generatedFile, status: "unchanged" };
  await writeFile(join(root, generatedFile), code, { flag: before === null ? "wx" : "w" });
  return { file: generatedFile, status: before === null ? "created" : "refreshed" };
}

/** Tells the types of `pakshi` which site this is. */
export async function registerSite(root: string) {
  if (hasSiteFile(root)) await write(root, forSite);
}

interface App {
  readonly look: SiteLook;
  /** It is made with TanStack Start, which says while it is built where they are. */
  readonly hasServerFunctions: boolean;
}

/** The same in an app that has a Worker of its own, which imports `withPakshi` from the file. */
export async function registerApp(root: string, app: App) {
  if (!hasSiteFile(root)) return;
  const { handlers, leftOut } = await handlersOfApp(root);
  const generated = await write(root, await appWrapper(root, app, handlers));
  return { generated, leftOut };
}

/** A test doesn't know what the site belongs to, so it leaves a file that is there. */
export async function registerForTest(root: string) {
  if (!existsSync(join(root, generatedFile))) await registerSite(root);
}
