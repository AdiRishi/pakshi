#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Templates } from "./build-starter.ts";

const templates: Templates = JSON.parse(
  readFileSync(new URL("./templates.json", import.meta.url), "utf8"),
);
const usage = `Usage: create-pakshi <directory> [--example ${Object.keys(templates).join("|")}] [--no-install]`;

function createSite() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      example: { type: "string", default: "starter" },
      "no-install": { type: "boolean" },
    },
  });
  if (values.help) {
    process.stdout.write(`${usage}\nUse . for an empty current directory.\n`);
    return;
  }
  const [directory] = positionals;
  const { example } = values;
  const selected = Object.entries(templates).find(([name]) => name === example);
  if (!directory || positionals.length !== 1 || !selected) throw new Error(usage);
  const cwd = resolve(directory);
  mkdirSync(cwd, { recursive: true });
  if (readdirSync(cwd).length > 0) {
    throw new Error(`${cwd} is not empty. Choose a new or empty directory.`);
  }

  const name = basename(cwd)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "");
  const starter = join(import.meta.dirname, "templates", example);
  for (const file of readdirSync(starter)) {
    cpSync(join(starter, file), join(cwd, file === "gitignore" ? ".gitignore" : file), {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
  }
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ ...selected[1], name: name || "pakshi-site" }, null, 2) + "\n",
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
