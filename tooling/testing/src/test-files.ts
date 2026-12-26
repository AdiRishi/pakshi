import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { sep } from "node:path";

const [argument, ...extra] = process.argv.slice(2);
const filter = argument?.toLowerCase();
const check = filter === "--check";
if (!filter || extra.length || (!check && filter.startsWith("-"))) {
  console.error("Run pnpm test:files with one path fragment like orders.test.ts or tests/unit/.");
  process.exit(1);
}

const tests = globSync(
  "{apps,cloud,examples,modules,packages,tooling}/*/{src,tests}/**/*.test.{ts,tsx}",
);
const workspaces = new Set<string>();
for (const path of tests) {
  const [folder, name, ...file] = path.split(sep);
  if (check || file.join("/").toLowerCase().includes(filter)) workspaces.add(`${folder}/${name}`);
}

const silent = [...workspaces].filter(
  (workspace) => !JSON.parse(readFileSync(`${workspace}/package.json`, "utf8")).scripts?.test,
);
if (silent.length) {
  console.error(`Nobody runs these tests. Add a "test" script to package.json of:`);
  for (const workspace of silent) console.error(`- ${workspace}`);
  process.exitCode = 1;
} else if (!workspaces.size) {
  console.error(`No test files match "${filter}".`);
  process.exitCode = 1;
} else if (!check) {
  const packages = [...workspaces].map((workspace) => `--filter=./${workspace}`);
  const result = spawnSync("turbo", ["run", "test", ...packages, "--", filter], {
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
