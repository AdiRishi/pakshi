import { hash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { dirname, normalize, sep } from "node:path";

import { runTests } from "./test.ts";

const [argument, ...args] = process.argv.slice(2);
const check = argument === "--check";
const packages = "{apps,cloud,examples,modules,packages,tooling}/*";
if (check) {
  for (const config of globSync(`${packages}/tsconfig.json`)) {
    const workspace = dirname(config);
    const { scripts } = JSON.parse(readFileSync(`${workspace}/package.json`, "utf8"));
    if (!scripts?.typecheck) {
      console.error(`Add a typecheck script to ${workspace}/package.json so CI checks ${config}.`);
      process.exitCode = 1;
    }
  }
}

const tests = globSync(`${packages}/{src,tests}/**/*.test.{ts,tsx}`).map((path) => {
  const [folder, name, ...file] = path.split(sep);
  return { path, workspace: `${folder}/${name}`, file: file.join("/") };
});
const workspaces = new Set<string>();
let selection: string[];

if (argument === "--case") {
  const [path, title, ...extra] = args;
  if (!path || !title || extra.length) {
    console.error("Run pnpm test:case with a repo-relative file and the full test name.");
    process.exit(1);
  }
  const filename = normalize(path.replaceAll("\\", "/"));
  const test = tests.find((candidate) => candidate.path === filename);
  if (!test) {
    console.error(`No test file at "${path}".`);
    process.exit(1);
  }
  workspaces.add(test.workspace);
  const reporter = "tooling/testing/src/one-case.ts";
  // The reporter lives outside the selected package. Only case runs need it in Turbo's key.
  const version = hash("sha256", readFileSync(reporter));
  selection = [
    test.file,
    "-t",
    `^${RegExp.escape(title)}$`,
    "--reporter=verbose",
    "--hideSkippedTests",
    `--reporter=../../${reporter}?v=${version}`,
  ];
} else {
  if (!argument || args.length || (!check && argument.startsWith("-"))) {
    console.error("Run pnpm test:files with one path fragment like orders.test.ts or tests/unit/.");
    process.exit(1);
  }
  const filter = argument.toLowerCase();
  for (const test of tests) {
    if (check || test.file.toLowerCase().includes(filter)) workspaces.add(test.workspace);
  }
  if (!workspaces.size) {
    console.error(`No test files match "${filter}".`);
    process.exit(1);
  }
  selection = [filter];
}

const runner = "node ../../tooling/testing/src/test-args.ts";
const unsupported = [...workspaces].filter((workspace) => {
  const { scripts } = JSON.parse(readFileSync(`${workspace}/package.json`, "utf8"));
  return !scripts?.test?.includes(runner);
});
if (unsupported.length) {
  console.error(`Use "${runner} vitest run" in the test script to support test filters:`);
  for (const workspace of unsupported) console.error(`- ${workspace}`);
  process.exitCode = 1;
} else if (!check) {
  const filters = [...workspaces].map((workspace) => `--filter=./${workspace}`);
  runTests(filters, selection);
}
