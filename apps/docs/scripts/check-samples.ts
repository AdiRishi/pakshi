import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtempDisposable, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { createInterface } from "node:readline";

import { Generator, getConfig } from "@tanstack/router-generator";

import { readGuide, type Sample } from "./guide.ts";

const starter = "node_modules/@example/starter";
const installed = "node_modules/pakshi/dist";
const docs = join(installed, "docs");
const guides = new Set((await readdir(docs)).filter((file) => file.endsWith(".md")));
for (const file of await readdir("../../docs"))
  if (file.endsWith(".mdx")) guides.add(parse(file).name + ".md");
const pages = [...guides].map((file) => join(docs, file));
pages.push(join(starter, "AGENTS.md"), join(installed, "llms.txt"));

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
const starterEdits = new Map([
  ["AGENTS", ["src/site.ts", "src/routes/index.tsx", "tests/site.test.ts"]],
  ["forms", ["src/site.ts", "src/routes/contact.tsx", "tests/enquiries.test.ts"]],
  ["testing", ["src/site.ts", "tests/notes.test.ts"]],
  ["blocks", ["src/routes/__root.tsx", "src/styles.css"]],
]);
const withoutProject = new Set([
  "agents",
  "backups",
  "deploy",
  "errors",
  "faults",
  "host",
  "index",
  "limits",
  "llms",
  "move",
  "products",
  "teams",
  "what-to-use",
]);

const typeScript = /\.tsx?$/u;

async function samples(page: string, name: string) {
  const files = await readGuide(page, installed);
  if (![...files.keys()].some((file) => typeScript.test(file))) {
    if (withoutProject.has(name)) return;
    throw new Error(`${page} is missing its TypeScript samples.`);
  }
  const base = continues.get(name);
  if (base) {
    for (const [file, sample] of await readGuide(join(docs, base + ".md"), installed)) {
      if (files.has(file))
        throw new Error(`${page} already inherits ${file} from ${sample.page}:${sample.line}.`);
      files.set(file, sample);
    }
  }
  for (const file of starterEdits.get(name) ?? ["src/site.ts"])
    if (!files.has(file)) throw new Error(`${page} is missing ${file}.`);
  return files;
}

async function prepare(name: string, folder: string, files: Map<string, Sample>) {
  const hasWorker = files.has("src/worker.ts");
  const editsStarter = starterEdits.has(name);
  const paths = editsStarter
    ? ["tsconfig.json", "vite.config.ts", "src", "tests"]
    : ["tsconfig.json", "vite.config.ts", "src/router.tsx", "src/routes/__root.tsx"];
  for (const path of paths) await cp(join(starter, path), join(folder, path), { recursive: true });
  if (!editsStarter) {
    if (!hasWorker) await cp(join(starter, "src/pakshi.gen.ts"), join(folder, "src/pakshi.gen.ts"));
    if (![...files.keys()].some((file) => /\.test\.tsx?$/u.test(file))) {
      await mkdir(join(folder, "tests"));
      await writeFile(join(folder, "tests/starts.test.ts"), starts);
    }
  }
  for (const [file, { code }] of files) {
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
  await new Generator({
    config: getConfig({ disableLogging: true }, folder),
    root: folder,
    writeRouteFiles: false,
  }).run();
}

async function compile(projects: string[], typed: Map<string, Sample>) {
  const pending = new Map(typed);
  const tsc = spawn("tsc", ["-b", ...projects, "--listFiles", "--pretty", "false"], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  createInterface({ input: tsc.stdout }).on("line", (line) => {
    const [, path, row] = /^(.+)\((\d+),\d+\):/u.exec(line) ?? [];
    if (path && row) {
      const sample = typed.get(resolve(path));
      if (sample) console.error(`${sample.page}:${sample.line + Number(row)}`);
    } else if (isAbsolute(line)) {
      pending.delete(line);
      return;
    }
    console.error(line);
  });
  await once(tsc, "close");
  if (tsc.exitCode !== 0) throw new Error("Guide compilation failed.");
  if (pending.size) {
    const skipped = [...pending].map(
      ([file, sample]) => `${sample.page}:${sample.line} TypeScript skipped ${file}.`,
    );
    throw new Error(skipped.join("\n"));
  }
}

const selected = new Set(process.argv.slice(2));
for (const name of selected)
  if (!pages.some((page) => parse(page).name === name)) throw new Error(`Unknown guide: ${name}`);
await mkdir(".samples", { recursive: true });
await using samplesDir = await mkdtempDisposable(".samples/run-");
const output = samplesDir.path;
const projects: string[] = [];
const typed = new Map<string, Sample>();
for (const page of pages) {
  const name = parse(page).name;
  if (selected.size && !selected.has(name)) continue;
  const files = await samples(page, name);
  if (!files) continue;
  const folder = resolve(output, name);
  projects.push(folder);
  await prepare(name, folder, files);
  for (const [file, sample] of files)
    if (typeScript.test(file)) typed.set(join(folder, file), sample);
}
if (projects.length) {
  await compile(projects, typed);
  await writeFile(
    join(output, "vitest.config.ts"),
    'export default { test: { projects: ["*/vite.config.ts"], maxWorkers: 3 } };\n',
  );
  execFileSync("vitest", ["run", "--root", output], { stdio: "inherit" });
}
