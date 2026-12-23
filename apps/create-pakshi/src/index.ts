#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { StarterManifest } from "./build-starter.ts";

const usage = "Usage: create-pakshi <directory> [--no-install]";

function createSite() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      "no-install": { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\nUse . for an empty current directory.\n`);
    return;
  }
  const [directory] = positionals;
  if (!directory || positionals.length !== 1) throw new Error(usage);
  const cwd = resolve(directory);
  mkdirSync(cwd, { recursive: true });
  if (readdirSync(cwd).length > 0) {
    throw new Error(`${cwd} is not empty. Choose a new or empty directory.`);
  }

  const manifest: StarterManifest = JSON.parse(
    readFileSync(new URL("./manifest.json", import.meta.url), "utf8"),
  );
  const name = basename(cwd)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
  const starter = join(import.meta.dirname, "starter");
  for (const file of readdirSync(starter)) {
    cpSync(join(starter, file), join(cwd, file), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  }
  copyFileSync(
    new URL("./gitignore", import.meta.url),
    join(cwd, ".gitignore"),
    constants.COPYFILE_EXCL,
  );
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ ...manifest, name: name || "pakshi-site" }, null, 2) + "\n",
    { flag: "wx" },
  );

  if (!values["no-install"]) execFileSync("pnpm", ["install"], { cwd, stdio: "inherit" });
  process.stdout.write(
    `Created ${cwd}\nRun ${values["no-install"] ? "pnpm install, then " : ""}pnpm dev in that directory.\n`,
  );
}

try {
  createSite();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
