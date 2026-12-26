import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";

import { expect, onTestFinished } from "vitest";

/** Without this, Vite would take the site for one that is being tested, and its build for no real one. */
export const siteEnv = { ...process.env, NODE_ENV: undefined, VITEST: "", NO_COLOR: "1" };

export const workspace = resolve(import.meta.dirname, "../../../..");

/** Cloudflare registers Workers by name across all checkouts on this computer. */
export function workerName(app: string, name: string) {
  return `${name}-${hash("sha256", app).slice(0, 12)}`;
}

export function wranglerConfig(name: string) {
  return {
    name,
    main: "src/worker.ts",
    compatibility_date: "2026-12-01",
    compatibility_flags: ["nodejs_compat"],
    services: [{ binding: "PAKSHI", service: `${name}-runtime`, props: { door: "site" } }],
  };
}

export type OnCleanup = (release: () => Promise<void>) => void;

/** The site in a folder of this workspace, somewhere else and without data, with these packages. */
export async function copySite(
  source: string,
  packagesOf: string,
  onCleanup: OnCleanup = onTestFinished,
) {
  // Vite doesn't watch a folder inside of node_modules.
  const site = await mkdtemp(join(workspace, "tooling/e2e/.site-"));
  onCleanup(() => rm(site, { recursive: true }));
  await cp(join(workspace, source), site, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|\.\w+)$/u.test(path),
  });
  // A folder of its own, because Vite keeps its cache there.
  const installed = join(workspace, packagesOf, "node_modules");
  await mkdir(join(site, "node_modules"));
  const packages = (await readdir(installed)).filter((name) => name !== ".vite");
  await Promise.all(
    packages.map((name) => symlink(join(installed, name), join(site, "node_modules", name))),
  );
  return site;
}

/** Runs `vite dev` in the folder of a site until the test ends, and reads what it prints. */
export async function startDev(cwd: string, ...options: readonly string[]) {
  let terminal = "";
  const vite = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "dev", ...options], {
    cwd,
    env: siteEnv,
  });
  onTestFinished(() => void vite.kill());
  vite.stdout.on("data", (text) => (terminal += text));
  vite.stderr.on("data", (text) => (terminal += text));
  const see = (text: RegExp | string, timeout = 20_000) =>
    expect.poll(() => terminal, { timeout }).toMatch(text);

  // Vite takes a few seconds, or half a minute on a busy machine.
  await see(/Studio:.*\n/u, 60_000);
  await see(/Local:.*\n/u);
  const addressOf = (name: string) =>
    new RegExp(String.raw`${name}:\s+(http:\S+?)/?\n`, "u").exec(terminal)?.[1] ?? "";
  return {
    pid: vite.pid,
    address: addressOf("Local"),
    studio: addressOf("Studio"),
    see,
    printed: () => terminal,
  };
}
