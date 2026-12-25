import { globSync, readFileSync } from "node:fs";
import { sep } from "node:path";

const tests = globSync(
  "{apps,cloud,examples,modules,packages,tooling}/*/{src,tests}/**/*.test.{ts,tsx}",
);
const workspaces = new Set(tests.map((path) => path.split(sep).slice(0, 2).join("/")));
const silent = [...workspaces].filter(
  (workspace) => !JSON.parse(readFileSync(`${workspace}/package.json`, "utf8")).scripts?.test,
);
if (silent.length) {
  console.error(`Nobody runs these tests. Add a "test" script to package.json of:`);
  for (const workspace of silent) console.error(`- ${workspace}`);
  process.exitCode = 1;
}
