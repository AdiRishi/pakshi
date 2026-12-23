import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import effect from "effect/package.json" with { type: "json" };

const directory = join(import.meta.dirname, "../.repos/effect");
const tag = `effect@${effect.version}`;
const upstream = "https://github.com/Effect-TS/effect.git";

if (existsSync(directory)) {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8" });
  if (!existsSync(join(directory, ".git")) || git("status", "--porcelain").trim()) {
    throw new Error(`Cannot update ${directory}. Expected a clean Git checkout.`);
  }
  git("fetch", "--depth=1", upstream, `refs/tags/${tag}`);
  git("switch", "--detach", "FETCH_HEAD");
} else {
  execFileSync("git", ["clone", "--depth=1", "--branch", tag, upstream, directory], {
    stdio: "inherit",
  });
}
