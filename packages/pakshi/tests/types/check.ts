// Type-checks each example site on its own, because each one registers its own router, and then the
// mistakes, which all have to fail.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dirname;
const sites = await readdir(join(here, "sites"));

async function check(folder: string) {
  const compiler = spawn("tsc", ["-p", join(here, folder)], { stdio: "inherit" });
  const [status] = await once(compiler, "exit");
  if (status !== 0) process.exitCode = 1;
}

await Promise.all(["mistakes", ...sites.map((site) => join("sites", site))].map(check));
