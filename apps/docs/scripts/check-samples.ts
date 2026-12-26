import { execFileSync } from "node:child_process";
import { access, cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";

import { Generator, getConfig } from "@tanstack/router-generator";

const starter = "node_modules/@example/starter";
const installed = "node_modules/pakshi/dist";
const docs = join(installed, "docs");
const output = ".samples";
const pages = (await readdir(docs))
  .filter((file) => file.endsWith(".md"))
  .map((file) => join(docs, file));
pages.push(join(starter, "AGENTS.md"), join(installed, "llms.txt"));

const register = `
import type {} from "@tanstack/react-start";
import type { site } from "./site";
declare module "pakshi" {
  interface Register { site: typeof site; }
}
`;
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

const continues = new Map([
  ["pages", "content"],
  ["cart", "shop"],
]);
const copiedBlocks = new Map([
  ["blocks", ["header"]],
  ["checkout", ["checkout", "order"]],
]);

async function samples(page: string) {
  const files = new Map<string, string>();
  const text = await readFile(page, "utf8");
  for (const [, link] of text.matchAll(/\]\((\.\/[^)#]+|node_modules\/pakshi\/[^)#]+)\)/gu)) {
    if (link)
      await access(
        link.startsWith("./")
          ? join(dirname(page), link)
          : link.replace("node_modules/pakshi", installed),
      );
  }
  const base = continues.get(parse(page).name);
  const source = base ? (await readFile(join(docs, base + ".md"), "utf8")) + text : text;
  for (const [, language, info, code] of source.matchAll(
    /^```(tsx?|css|json)\b(.*)\n([\s\S]*?)^```$/gmu,
  )) {
    const title = /title="([^"]+)"/u.exec(info ?? "")?.[1];
    if (!title || !code || files.has(title))
      throw new Error(`${page} needs a distinct file name for each ${language} sample.`);
    if (language === "json") JSON.parse(code);
    files.set(title, code);
  }
  return files;
}

await rm(output, { recursive: true, force: true });
const projects: string[] = [];
for (const page of pages) {
  const files = await samples(page);
  if (![...files.keys()].some((file) => /\.tsx?$/u.test(file))) continue;
  const name = parse(page).name;
  const folder = resolve(output, name);
  projects.push(folder);
  for (const path of ["tsconfig.json", "vite.config.ts", "src/router.tsx", "src/routes/__root.tsx"])
    await cp(join(starter, path), join(folder, path));
  if (!files.has("src/site.ts"))
    await cp(join(starter, "src/site.ts"), join(folder, "src/site.ts"));
  if (!files.has("src/routes/index.tsx")) files.set("src/routes/index.tsx", homepage);
  const hasWorker = files.has("src/worker.ts");
  if (!hasWorker) files.set("src/pakshi.gen.ts", register);
  if (![...files.keys()].some((file) => file.endsWith(".test.ts")))
    files.set("tests/starts.test.ts", starts);
  for (const [file, code] of files) {
    const path = join(folder, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, code);
  }
  const blocks = copiedBlocks.get(name);
  if (hasWorker || blocks) {
    const manifest = join(folder, "package.json");
    if (name === "worker")
      await writeFile(manifest, JSON.stringify({ dependencies: { pakshi: "*" } }));
    else await cp(join(starter, "package.json"), manifest);
    if (name === "checkout") await writeFile(join(folder, "src/styles.css"), "");
    const args = blocks ? ["add", ...blocks] : ["generate"];
    execFileSync("pakshi", args, { cwd: folder, stdio: "inherit" });
    await rm(manifest);
  }
  await new Generator({ config: getConfig({ disableLogging: true }, folder), root: folder }).run();
}
execFileSync("tsc", ["-b", ...projects], { stdio: "inherit" });
await writeFile(
  join(output, "vitest.config.ts"),
  'export default { test: { projects: ["*/vite.config.ts"], maxWorkers: 3 } };\n',
);
execFileSync("vitest", ["run", "--root", output], { stdio: "inherit" });
