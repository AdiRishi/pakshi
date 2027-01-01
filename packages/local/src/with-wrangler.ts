import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync, watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";

import { runBeside, type Terminal } from "./beside.ts";
import { sayLeftOut } from "./existing-app/find-files.ts";
import { findWrangler } from "./existing-app/read-app.ts";
import { freePort } from "./free-port.ts";
import { readLook } from "./look.ts";
import { registerApp } from "./register.ts";
import { hasSiteFile } from "./site-files.ts";

/** As Wrangler numbers it, if it is free. */
const usualPort = 8787;

const noWrangler =
  "`npx pakshi dev` is for an app that runs with `wrangler dev`, and this folder has no Wrangler. An app with Vite needs only its own `vite dev`, with pakshi() in the plugins.";
const noSite =
  "This folder has no src/site.ts, which says what Pakshi keeps for the app. Write it first.";
const noBinding = (name: string) =>
  `The Worker ${name} has no binding PAKSHI, so the app can't reach Pakshi. Add this to its Wrangler configuration: "services": [{ "binding": "PAKSHI", "service": "${name}-runtime", "props": { "door": "site" } }].`;
const notJoined =
  'The app doesn\'t answer for Pakshi yet. Export withPakshi({ fetch }) from the file of its Worker, with withPakshi of "./pakshi.gen".';

/**
 * Where Wrangler lists the Workers of this computer, as other apps of the owner find them. Vite's
 * plugin has a list of its own.
 */
function workersListOf(env: NodeJS.ProcessEnv) {
  const given = env["CLOUDFLARE_DEV_REGISTRY_PATH"] ?? env["WRANGLER_REGISTRY_PATH"];
  if (given !== undefined) return given;
  const old = join(homedir(), ".wrangler");
  const isOld = existsSync(old) && statSync(old).isDirectory();
  return join(
    isOld ? old : join(env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config"), ".wrangler"),
    "registry",
  );
}

export async function appSettings(root: string) {
  const { look, problems } = await readLook(root);
  // Vite's plugin sees TanStack Start itself, and here nobody has loaded it.
  const manifest = await readFile(join(root, "package.json"), "utf8").catch(() => "");
  const hasServerFunctions = manifest.includes('"@tanstack/react-start"');
  return { look, hasServerFunctions, problems };
}

/** Writes `src/pakshi.gen.ts` of an app. */
export async function writeGenerated(root: string) {
  const settings = await appSettings(root);
  const result = await registerApp(root, settings);
  if (!result) throw new Error(noSite);
  const notLoaded = sayLeftOut(result.leftOut);
  return {
    generated: result.generated,
    problems: notLoaded === null ? settings.problems : [...settings.problems, notLoaded],
  };
}

/** So long after a saved file the app can have another definition. Wrangler builds it first. */
const patience = 30_000;

/**
 * Runs `wrangler dev` for an app without Vite, and Pakshi beside it. It is over when Wrangler ends,
 * and gives back the code with which it did.
 */
export async function developWithWrangler(
  root: string,
  args: readonly string[],
  terminal: Terminal,
) {
  if (!hasSiteFile(root)) throw new Error(noSite);
  const wranglerOfApp = await findWrangler(root);
  if (!wranglerOfApp) throw new Error(noWrangler);
  const { readConfig, program } = wranglerOfApp;
  const { values } = parseArgs({
    args: [...args],
    strict: false,
    options: {
      port: { type: "string" },
      config: { type: "string", short: "c" },
      env: { type: "string", short: "e" },
    },
  });
  const { config, env, port: asked } = values;
  const {
    name = "worker",
    dev,
    services = [],
  } = readConfig({
    ...(typeof config === "string" && { config }),
    ...(typeof env === "string" && { env }),
  });
  const runtime = services.find(({ binding }) => binding === "PAKSHI")?.service;
  if (runtime === undefined) throw new Error(noBinding(name));

  for (const problem of (await writeGenerated(root)).problems) terminal.warn(problem);
  const port = typeof asked === "string" ? Number(asked) : await freePort(dev.port ?? usualPort);
  const workersList = workersListOf(process.env);
  const pakshi = await runBeside({
    root,
    name: runtime,
    site: { worker: name },
    address: `http://localhost:${port}`,
    // Wrangler takes them from several files.
    secrets: null,
    hasRoutes: false,
    notJoined,
    workersList,
    terminal,
  });

  const wrangler = spawn(
    process.execPath,
    [program, "dev", ...args, ...(asked === undefined ? ["--port", String(port)] : [])],
    {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, CLOUDFLARE_DEV_REGISTRY_PATH: workersList },
    },
  );
  // Miniflare ends this process by itself when somebody stops it, and an error does so too. Otherwise the
  // app would go on without anybody.
  process.on("exit", () => wrangler.kill());
  const ended = once(wrangler, "exit");

  /** The app is asked until then. At first, that is until it answers. */
  let askUntil = Infinity;
  let said: string | undefined;
  async function ask() {
    try {
      const read = await pakshi.readDefinition();
      if (read instanceof Object && read.problem) throw read.problem;
      said = undefined;
      return read !== null;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (reason !== said) terminal.error(`Pakshi: ${reason}`, { timestamp: true });
      said = reason;
      return false;
    }
  }
  async function follow() {
    while (wrangler.exitCode === null) {
      if (Date.now() < askUntil && (await ask()) && askUntil === Infinity) {
        askUntil = 0;
        await pakshi.checkVisits();
        pakshi.sayWhereStudioIs();
      }
      await delay(300);
    }
  }
  const following = follow();
  let written = Promise.resolve();
  let isWaiting = false;
  const watcher = watch(join(root, "src"), { recursive: true }, () => {
    askUntil = Math.max(askUntil, Date.now() + patience);
    // One after the other, or what an earlier save looked like could be written last.
    if (isWaiting) return;
    isWaiting = true;
    written = written.then(async () => {
      isWaiting = false;
      await writeGenerated(root).catch((error: Error) =>
        terminal.error(`Pakshi: ${error.message}`),
      );
    });
  });
  const endClock = pakshi.keepClock();

  const [code] = await ended;
  watcher.close();
  endClock();
  await following;
  await pakshi.stop();
  return typeof code === "number" ? code : 1;
}
