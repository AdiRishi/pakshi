import { copyFile, cp } from "node:fs/promises";
import { join, resolve } from "node:path";

import { installPacked } from "@repo/packaging/packed-copy";
import { checkMistakes } from "@repo/testing/mistakes";

const here = import.meta.dirname;
const source = resolve(here, "../..");
await using copy = await installPacked(source, [
  "pakshi",
  "effect",
  "@cloudflare/workers-types",
  "@tanstack/react-router",
  "react",
  "@types/node",
  "@types/react",
  "@repo/typescript-config",
  ".bin",
]);
const { project } = copy;
await cp(here, project, { recursive: true, filter: (path) => path !== join(here, "check.ts") });
const write = process.argv.includes("--write");
checkMistakes({
  project,
  file: join(project, "mistakes.ts"),
  write,
});
if (write && !process.exitCode) await copyFile(join(project, "ERRORS.md"), join(here, "ERRORS.md"));
