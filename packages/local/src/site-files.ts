import { existsSync } from "node:fs";
import { glob } from "node:fs/promises";
import { join } from "node:path";

export const siteFile = "src/site.ts";
export const hasSiteFile = (root: string) => existsSync(join(root, siteFile));

const patterns = {
  handlers: "handlers/**/*.{js,jsx,mjs,mts,ts,tsx}",
  studio: "studio/*.tsx",
  texts: "texts/*.json",
};

export const findSiteFiles = async (root: string, kind: keyof typeof patterns) =>
  (await Array.fromAsync(glob(patterns[kind], { cwd: join(root, "src") })))
    .map((file) => file.replaceAll("\\", "/"))
    .toSorted();

export const siteImports = `
import.meta.glob("/src/${patterns.handlers}", { eager: true });
const studio = import.meta.glob("/src/${patterns.studio}", { eager: true, import: "default", query: "?pakshi-studio" });
const texts = import.meta.glob("/src/${patterns.texts}", { eager: true, import: "default" });`;
