// Type-checks each example site on its own, because each one registers its own router, and then the
// mistakes, which all have to fail with what `mistakes/ERRORS.md` says. `--write` writes that file.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { checkMistakes, compilerOf } from "@repo/testing/mistakes";

const here = import.meta.dirname;
const sites = await readdir(join(here, "sites"));

async function check(site: string) {
  const project = join(here, "sites", site);
  const compiler = spawn(compilerOf(project), ["-p", project], { stdio: "inherit" });
  const [status] = await once(compiler, "exit");
  if (status !== 0) process.exitCode = 1;
}

await Promise.all(sites.map(check));
checkMistakes({
  project: join(here, "mistakes"),
  file: join(here, "mistakes/mistakes.ts"),
  write: process.argv.includes("--write"),
});
