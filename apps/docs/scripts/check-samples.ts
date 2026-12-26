// Makes a site out of the TypeScript on each page of the docs, and compiles it. Then Pakshi's Runtime
// starts each site, which finds the mistakes in a definition that types can't show.
import { spawnSync } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { checkBuild } from "./samples/check-build.ts";
import { checkTypes } from "./samples/check-types.ts";
import { readPages } from "./samples/read-pages.ts";
import { writeProject } from "./samples/write-project.ts";

const output = ".samples";
await rm(output, { recursive: true, force: true });

const pages = (await readPages("../../docs")).filter(({ samples }) =>
  samples.some(({ language }) => language === "ts" || language === "tsx"),
);
const projects = await Promise.all(
  pages.map((page) => writeProject(page, join(process.cwd(), output, page.name))),
);

const problems = (
  await Promise.all([...projects.map(checkTypes), ...projects.map(checkBuild)])
).flat();
if (problems.length) {
  console.error(problems.join("\n\n"));
  process.exit(1);
}

await writeFile(
  join(output, "vitest.config.ts"),
  `export default { test: { projects: ["*/vite.config.ts"] } };\n`,
);
// The guide for modules has a whole module, and its own test says whether that works.
const { status } = spawnSync("vitest", ["run", "--root", output, "starts", "follow"], {
  stdio: "inherit",
});
process.exitCode = status ?? 1;
