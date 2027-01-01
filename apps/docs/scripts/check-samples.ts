import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cp,
  glob,
  mkdir,
  mkdtempDisposable,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
import { createInterface } from "node:readline";

import { readGuide, type Sample } from "@repo/packaging/guide";
import { installPacked } from "@repo/packaging/packed-copy";
import { Generator, getConfig } from "@tanstack/router-generator";
import { parseCLI } from "vitest/node";

const starter = "node_modules/@example/starter";
// Turbo can restore dist over an older build that still has retired guides.
await using sdk = await installPacked(resolve("node_modules/pakshi"), []);
const { installed } = sdk;
const docs = join(installed, "docs");
const guides = new Set((await readdir(docs)).filter((file) => file.endsWith(".md")));
const index = await readFile(join(installed, "llms.txt"), "utf8");
for (const file of await readdir("../../docs")) {
  if (!file.endsWith(".mdx")) continue;
  const guide = parse(file).name + ".md";
  guides.add(guide);
  if (file !== "index.mdx" && file !== "what-to-use.mdx" && !index.includes(`](./docs/${guide}`))
    throw new Error(`Link ${file} from docs/what-to-use.mdx. Installed agents find guides there.`);
}
const pages = [...guides].map((file) => join(docs, file));
pages.push("../create-pakshi/template/AGENTS.md", join(installed, "llms.txt"));

const checks = new Map<string, string>();
const names = new Set(pages.map((page) => parse(page).name));
for await (const file of glob("tests/integration/*.test.ts")) {
  const name = parse(file).base.replace(".test.ts", "");
  if (!names.has(name)) throw new Error(`No guide for ${file}.`);
  checks.set(name, file);
}
const continues = new Map([
  ["pages", "content"],
  ["cart", "shop"],
  ["existing-app", "pages"],
]);
const copiedBlocks = new Map([
  ["blocks", ["header"]],
  ["checkout", ["checkout", "order"]],
]);
const home = ["src/site.ts", "src/pages.ts", "src/routes/index.tsx", "tests/site.test.ts"];
const existingApps = new Set(["existing-app", "worker", "app-users"]);
const requiredFiles = new Map([
  ["sailing-club", home],
  [
    "shop",
    ["src/site.ts", "src/pages.ts", "src/routes/index.tsx", "src/routes/products.$slug.tsx"],
  ],
  ["cart", ["src/cart.ts", "src/routes/cart.tsx", "tests/cart.test.ts"]],
  [
    "payments",
    ["src/site.ts", "src/sales.ts", "src/routes/courses.tsx", "src/handlers/refunds.ts"],
  ],
  [
    "subscriptions",
    ["src/site.ts", "src/membership.ts", "src/routes/membership.tsx", "tests/renewal.test.ts"],
  ],
  ["records", home],
  ["actions", home],
  ["studio", ["src/site.ts", "src/studio/roster.tsx", "src/desk.ts"]],
  ["forms", ["src/site.ts", "src/routes/contact.tsx", "tests/enquiries.test.ts"]],
  ["testing", ["src/site.ts", "tests/notes.test.ts"]],
  ["blocks", ["src/routes/__root.tsx", "src/styles.css"]],
  ["modules", ["src/check.ts", "tests/delivery.test.ts"]],
  ["install-module", ["src/site.ts", "src/pickup.ts", "src/routes/pickup.tsx"]],
]);
const withoutProject = new Set([
  "AGENTS",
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
  "delivery",
  "markets",
  "payment-providers",
  "products",
  "reference",
  "staff-orders",
  "organizations",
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
  if (name === "existing-app") {
    const articles = "src/articles.ts";
    const source = await readGuide(join(docs, "content.md"), installed);
    const queries = source.get(articles);
    if (!queries || files.has(articles))
      throw new Error(`${page} must use ${articles} from content.md.`);
    files.set(articles, queries);
  }
  for (const file of requiredFiles.get(name) ?? ["src/site.ts"])
    if (!files.has(file)) throw new Error(`${page} is missing ${file}.`);
  return files;
}

async function writeSamples(folder: string, files: Map<string, Sample>) {
  const typed = new Map<string, Sample>();
  for (const [file, sample] of files) {
    const path = join(folder, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, sample.code);
    if (typeScript.test(file)) typed.set(path, sample);
  }
  return typed;
}

async function prepare(name: string, folder: string, files: Map<string, Sample>) {
  const hasWorker = files.has("src/worker.ts");
  const editsStarter = !existingApps.has(name);
  const paths = editsStarter
    ? ["tsconfig.json", "vite.config.ts", "src", "tests"]
    : ["tsconfig.json", "vite.config.ts", "src/router.tsx", "src/routes/__root.tsx"];
  for (const path of paths) await cp(join(starter, path), join(folder, path), { recursive: true });
  if (!editsStarter && !hasWorker)
    await cp(join(starter, "src/pakshi.gen.ts"), join(folder, "src/pakshi.gen.ts"));
  const tests = join(folder, "tests");
  const check = checks.get(name);
  if (check) {
    await cp("tests/local.ts", join(tests, "local.ts"));
    if (name === "existing-app" || name === "worker")
      await cp("tests/contact.ts", join(tests, "contact.ts"));
    await cp(check, join(folder, check));
  } else if (![...files.keys()].some((file) => /\.test\.tsx?$/u.test(file))) {
    throw new Error(`Missing guide test for ${name}.`);
  }
  const typed = await writeSamples(folder, files);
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
  return typed;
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

const args = process.argv.slice(2);
const selected = new Set<string>();
while (args[0] && names.has(args[0]) && !withoutProject.has(args[0])) {
  selected.add(args[0] === "module-actions" ? "install-module" : args[0]);
  args.shift();
}
const { filter: paths, options } = parseCLI(["vitest", "run", ...args]);
// File-based projects inherit the CLI limit but not the root config's maxWorkers.
if (options.maxWorkers === undefined) args.unshift("--maxWorkers=3");
if (selected.size && paths.length) throw new Error(`Unknown guide: ${paths[0]}`);
const nodeFiles = selected.size
  ? []
  : await Array.fromAsync(glob("tests/integration/node/**/*.test.ts"));
const testFiles = [...nodeFiles, ...checks.values()];
const matched = new Set(
  paths.flatMap((path) => {
    const fragment = path.toLowerCase().replace(/:\d+$/u, "");
    const found = testFiles.filter((file) => file.toLowerCase().includes(fragment));
    if (!found.length) throw new Error(`No test files match "${path}".`);
    return found;
  }),
);
const matches = (file: string | undefined) =>
  !paths.length || (file !== undefined && matched.has(file));
const nodeTests = nodeFiles.filter(matches);

await mkdir(".samples", { recursive: true });
await using samplesDir = await mkdtempDisposable(".samples/run-");
const output = samplesDir.path;
const projects: string[] = [];
const typed = new Map<string, Sample>();

for (const page of pages) {
  const name = parse(page).name;
  if (name === "module-actions") continue;
  if (selected.size && !selected.has(name)) continue;
  if (!matches(checks.get(name))) continue;
  const files = await samples(page, name);
  if (!files) continue;
  const folder = resolve(output, name);
  if (name === "install-module") {
    const author = await readGuide(join(docs, "module-actions.md"), installed);
    const pickups = join(folder, "node_modules/@kiln/pickups");
    await compile([pickups], await writeSamples(pickups, author));
  }
  projects.push(folder);
  for (const [path, sample] of await prepare(name, folder, files)) typed.set(path, sample);
}
if (projects.length) await compile(projects, typed);
const suites = [
  ...(nodeTests.length ? [{ test: { include: nodeTests } }] : []),
  ...(projects.length ? [join(output, "*/vite.config.ts")] : []),
];
const config = join(output, "vitest.config.ts");
await writeFile(config, `export default ${JSON.stringify({ test: { projects: suites } })};\n`);
execFileSync("vitest", ["run", "--config", config, ...args], { stdio: "inherit" });
