import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { normalize, sep } from "node:path";

const [argument, ...args] = process.argv.slice(2);
const check = argument === "--check";
const tests = globSync(
  "{apps,cloud,examples,modules,packages,tooling}/*/{src,tests}/**/*.test.{ts,tsx}",
).map((path) => {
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

const silent = [...workspaces].filter(
  (workspace) => !JSON.parse(readFileSync(`${workspace}/package.json`, "utf8")).scripts?.test,
);
if (silent.length) {
  console.error(`Nobody runs these tests. Add a "test" script to package.json of:`);
  for (const workspace of silent) console.error(`- ${workspace}`);
  process.exitCode = 1;
} else if (!check) {
  const packages = [...workspaces].map((workspace) => `--filter=./${workspace}`);
  const result = spawnSync("turbo", ["run", "test", ...packages, "--", ...selection], {
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
