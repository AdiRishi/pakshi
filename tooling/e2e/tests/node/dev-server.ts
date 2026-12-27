import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { BoundSocket } from "node:net";
import { join, resolve } from "node:path";

import { onTestFinished } from "vitest";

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
  await copySiteInto(source, packagesOf, site);
  return site;
}

export async function copySiteInto(source: string, packagesOf: string, site: string) {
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
}

/** Runs `vite dev` in the folder of a site until the test ends, and reads what it prints. */
export function startDev(cwd: string, ...options: readonly string[]) {
  return startDevWithCleanup(onTestFinished, cwd, ...options);
}

export async function startDevWithCleanup(
  onCleanup: OnCleanup,
  cwd: string,
  ...options: readonly string[]
) {
  const ownGroup = process.platform !== "win32";
  const args = ["node_modules/vite/bin/vite.js", "dev", ...options];
  // Sharing Vite's default port forces parallel tests to restart the site and its Runtime.
  if (!options.includes("--port")) {
    using socket = new BoundSocket();
    args.push("--port", String(socket.address().port));
  }
  const vite = spawn(process.execPath, args, {
    cwd,
    env: { ...siteEnv, CLOUDFLARE_CF_FETCH_ENABLED: "false" },
    detached: ownGroup,
  });
  const { pid } = vite;
  function forceStop() {
    if (!ownGroup || !pid) return vite.kill("SIGKILL");
    try {
      process.kill(-pid, "SIGKILL");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
    }
  }
  // If Vite crashes, its Workers can outlive it and keep its pipes open.
  if (ownGroup) vite.once("exit", forceStop);

  let terminal = "";
  let ended: string | undefined;
  const waiting = new Set<() => void>();
  for (const output of [vite.stdout, vite.stderr]) {
    output.setEncoding("utf8").on("data", (text: string) => {
      terminal += text;
      for (const check of waiting) check();
    });
  }
  const closed = new Promise<void>((resolve) => {
    vite.once("error", (error) => {
      ended = error.message;
    });
    vite.once("close", (code, signal) => {
      ended ??= `Vite exited with ${signal ?? `code ${code}`}`;
      for (const check of waiting) check();
      resolve();
    });
  });

  function stop() {
    if (!vite.killed && vite.kill()) {
      const force = setTimeout(forceStop, 2_000);
      vite.once("exit", () => clearTimeout(force));
    }
    return closed;
  }

  async function waitFor<T>(description: string, read: () => T | null, timeout = 20_000) {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const fail = (reason: string) =>
      reject(new Error(`${reason} while waiting for ${description}\n${terminal}`));
    const check = () => {
      const result = read();
      if (result !== null) resolve(result);
      else if (ended) fail(ended);
    };
    const timer = setTimeout(() => fail("Timed out"), timeout);
    waiting.add(check);
    try {
      check();
      return await promise;
    } finally {
      clearTimeout(timer);
      waiting.delete(check);
    }
  }

  async function see(text: RegExp | string, timeout?: number) {
    const pattern = typeof text === "string" ? new RegExp(RegExp.escape(text), "u") : text;
    await waitFor(String(text), () => terminal.match(pattern), timeout);
  }

  try {
    onCleanup(stop);
    // Vite can take half a minute to start on a busy machine.
    const addresses = await waitFor(
      "the Local and Studio addresses",
      () => {
        const address = /Local:\s+(http:\S+?)\/?\r?\n/u.exec(terminal)?.[1];
        const studio = /Studio:\s+(http:\S+?)\/?\r?\n/u.exec(terminal)?.[1];
        return address && studio ? { address, studio } : null;
      },
      60_000,
    );
    return { pid, ...addresses, see, printed: () => terminal };
  } catch (error) {
    await stop();
    throw error;
  }
}
