import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { Generator, getConfig } from "@tanstack/router-generator";

import type { Page, Sample } from "./read-pages.ts";

const starter = "node_modules/@example/starter";
/** What `pakshi add` copies. */
const blocks = "node_modules/pakshi/dist/blocks";
/** What a new site has, and a guide doesn't repeat. */
const known = ["tsconfig.json", "vite.config.ts", "src/router.tsx", "src/routes/__root.tsx"];

/** What a few lines may use without an import. A whole file has to import it. */
const globals = (hasSite: boolean) => `
import type * as pakshi from "pakshi";
${hasSite ? 'import type { site as pagesSite } from "../src/site";' : ""}
declare global {
${["content", "defineSite", "field", "form", "money", "records", "refused", "single"]
  .map((name) => `  const ${name}: typeof pakshi.${name};`)
  .join("\n")}
${hasSite ? "  const site: typeof pagesSite;" : ""}
}
`;

/** For a block, which leads to it. */
const homepage = `
import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/")({ component: () => null });
`;

const starts = `
import { startTestSite } from "pakshi/testing";
import { it } from "vitest";
import { site } from "../src/site";

it("starts", async () => (await startTestSite(site)).stop());
`;

const tsconfigOfLines = {
  extends: "../tsconfig.json",
  compilerOptions: { noUnusedLocals: false },
  include: ["."],
};

export interface Project {
  readonly folder: string;
  readonly name: string;
  /** Files with a few lines each, by name. */
  readonly lines: ReadonlyMap<string, Sample>;
  readonly hasSite: boolean;
}

/** Makes a site out of the samples on one page, beside what every new site has. */
export async function writeProject(page: Page, folder: string): Promise<Project> {
  const write = async (path: string, text: string) => {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  };
  for (const file of known) await cp(join(starter, file), join(folder, file));

  if (page.samples.some(({ code }) => code.includes('"../blocks/'))) {
    await cp(blocks, join(folder, "src/blocks"), { recursive: true });
    await write("src/routes/index.tsx", homepage);
  }

  const lines = new Map<string, Sample>();
  for (const sample of page.samples) {
    if (sample.title !== null) await write(sample.title, sample.code);
    else lines.set(`sample-${lines.size + 1}.${sample.language}`, sample);
  }
  const hasSite = page.samples.some(({ title }) => title === "src/site.ts");
  if (hasSite) await write("tests/starts.test.ts", starts);
  if (lines.size) {
    await write("lines/globals.d.ts", globals(hasSite));
    await write("lines/tsconfig.json", JSON.stringify(tsconfigOfLines));
    for (const [name, { code }] of lines) await write(`lines/${name}`, `${code}export {};\n`);
  }
  await new Generator({ config: getConfig({ disableLogging: true }, folder), root: folder }).run();
  return { folder, name: page.name, lines, hasSite };
}
