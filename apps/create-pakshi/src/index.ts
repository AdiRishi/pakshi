#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";

import type { Manifest } from "./manifest.ts";

const usage =
  "Usage: npm create pakshi <folder> [-- --origin https://console.example --no-install]";
/** This command asks nothing, but people and agents say yes to every command that makes a project. */
const yes = { type: "boolean", short: "y" } as const;

function readArguments() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        origin: { type: "string" },
        "no-install": { type: "boolean", default: false },
        yes,
      },
    });
    const [folder, ...others] = positionals;
    return folder === undefined || others.length ? undefined : { folder, ...values };
  } catch {
    return undefined;
  }
}

/** npm, pnpm, Yarn and Bun all say who runs this, as in "pnpm/12.30.1 npm/? node/v26.13.0". */
const packageManager = /^[a-z]+/u.exec(process.env["npm_config_user_agent"] ?? "")?.[0] ?? "npm";

function createSite(cwd: string) {
  cpSync(join(import.meta.dirname, "template"), cwd, { recursive: true });
  renameSync(join(cwd, "gitignore"), join(cwd, ".gitignore"));

  const path = join(cwd, "package.json");
  const manifest: Manifest = JSON.parse(readFileSync(path, "utf8"));
  const name = basename(cwd)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");
  writeFileSync(path, `${JSON.stringify({ ...manifest, name: name || "my-site" }, null, 2)}\n`);

  // pnpm stops at a package with an install script that nobody allowed.
  if (packageManager === "pnpm")
    writeFileSync(
      join(cwd, "pnpm-workspace.yaml"),
      "allowBuilds:\n  esbuild: true\n  sharp: true\n  workerd: true\n",
    );
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const wanted = readArguments();
if (!wanted) fail(usage);
const { origin } = wanted;
if (origin !== undefined) {
  const url = URL.parse(origin);
  if (url?.protocol !== "https:" || url.origin !== origin)
    fail(
      "Use the HTTPS origin of your Pakshi Cloud console without a path, such as https://console.example.",
    );
}
const cwd = resolve(wanted.folder);
mkdirSync(cwd, { recursive: true });
if (readdirSync(cwd).some((file) => file !== ".git"))
  fail(`${cwd} isn't empty, so nothing was written. Choose a new folder.`);

createSite(cwd);
if (origin) writeFileSync(join(cwd, "pakshi.json"), `${JSON.stringify({ origin }, null, 2)}\n`);
if (!wanted["no-install"]) {
  const { status } = spawnSync(packageManager, ["install"], { cwd, stdio: "inherit" });
  if (status !== 0)
    fail(`The site is in ${cwd}, but its packages aren't. Run ${packageManager} install there.`);
}
const steps = [
  ...(cwd === process.cwd() ? [] : [`cd "${wanted.folder}"`]),
  ...(wanted["no-install"] ? [`${packageManager} install`] : []),
  `${packageManager} run dev`,
];
console.log(`Made a site in ${cwd}. Next:\n\n${steps.map((step) => `  ${step}`).join("\n")}\n`);
