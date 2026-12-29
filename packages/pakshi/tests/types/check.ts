import { execFileSync } from "node:child_process";
import { copyFile, cp, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { installPacked } from "@repo/packaging/packed-copy";
import { checkMistakes, compilerOf } from "@repo/testing/mistakes";

const here = import.meta.dirname;
await using copy = await installPacked(resolve(here, "../.."), [
  "react",
  "@tanstack/react-router",
  "@tanstack/react-start",
  "@types/node",
  "@types/react",
  "zod",
  ".bin",
]);
const { project } = copy;
for (const part of ["tsconfig.base.json", "sites", "mistakes"])
  await cp(join(here, part), join(project, part), { recursive: true });

// Each site registers its own account and router types.
const sites = (await readdir(join(project, "sites"))).map((site) => join("sites", site));
execFileSync(compilerOf(project), ["--build", ...sites], { cwd: project, stdio: "inherit" });

const write = process.argv.includes("--write");
const mistakes = join(project, "mistakes");
checkMistakes({ project: mistakes, file: join(mistakes, "advice.ts"), write });
if (write && !process.exitCode)
  await copyFile(join(mistakes, "ERRORS.md"), join(here, "mistakes/ERRORS.md"));
