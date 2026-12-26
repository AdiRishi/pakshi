import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, statSync, watch } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { AnotherCopy, runBeside, type Terminal } from "./beside.ts";
import { freePort } from "./free-port.ts";
import { readLook } from "./look.ts";
import { registerApp } from "./register.ts";

/** What Pakshi needs to know of an app's Worker. Wrangler reads it from any of its files. */
interface WorkerConfig {
  readonly name?: string | undefined;
  readonly dev: { readonly port?: number | undefined };
  readonly services?: readonly { readonly binding: string; readonly service: string }[];
}
interface Wrangler {
  readonly unstable_readConfig: (options: {
    readonly config?: string;
    readonly env?: string;
  }) => WorkerConfig;
}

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

/** The app's own Wrangler, and the program that it brings. */
async function findWrangler(root: string) {
  const { resolve } = createRequire(join(root, "package.json"));
  try {
    const [code, manifest] = [resolve("wrangler"), resolve("wrangler/package.json")];
    // SAFETY: Wrangler exports this, and a version without it fails with its own name here.
    const { unstable_readConfig: readConfig } = (await import(
      /* @vite-ignore */ pathToFileURL(code).href
    )) as Wrangler;
    return { readConfig, program: join(dirname(manifest), "bin/wrangler.js") };
  } catch (cause) {
    throw new Error(noWrangler, { cause });
  }
}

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

/** Writes `src/pakshi.gen.ts` of an app. */
export async function writeGenerated(root: string) {
  const { look, problems } = await readLook(root);
  // Only TanStack Start has some, and that needs Vite.
  await registerApp(root, { look, hasServerFunctions: false });
  return problems;
}

/** Whether the list has a Worker of this name that still runs. One that was killed can stand there too. */
async function isRunning(workersList: string, name: string) {
  const file = await readFile(join(workersList, name), "utf8").catch(() => null);
  if (file === null) return false;
  // SAFETY: Cloudflare's tools write this file. Without an address it is one of another version.
  const { debugPortAddress } = JSON.parse(file) as { readonly debugPortAddress?: string };
  if (debugPortAddress === undefined) return false;
  const { hostname, port } = new URL(`http://${debugPortAddress}`);
  const socket = connect(Number(port), hostname);
  const isThere = await once(socket, "connect").then(
    () => true,
    () => false,
  );
  socket.destroy();
  return isThere;
}

/** So long after a saved file the app can have another definition. Wrangler builds it first. */
const patience = 10_000;

/**
 * Runs `wrangler dev` for an app without Vite, and Pakshi beside it. It is over when Wrangler ends,
 * and gives back the code with which it did.
 */
export async function developWithWrangler(
  root: string,
  args: readonly string[],
  terminal: Terminal,
) {
  if (!existsSync(join(root, "src/site.ts"))) throw new Error(noSite);
  const { readConfig, program } = await findWrangler(root);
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

  for (const problem of await writeGenerated(root)) terminal.warn(problem);
  const port = typeof asked === "string" ? Number(asked) : await freePort(dev.port ?? usualPort);
  const workersList = workersListOf(process.env);
  if (await isRunning(workersList, runtime)) throw new AnotherCopy();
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
  const ask = () =>
    pakshi.readDefinition().then(
      (read) => {
        said = undefined;
        return read !== null;
      },
      (error: Error) => {
        if (error.message !== said) terminal.error(`Pakshi: ${error.message}`, { timestamp: true });
        said = error.message;
        return false;
      },
    );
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
  const watcher = watch(join(root, "src"), { recursive: true }, () => {
    writeGenerated(root).catch((error: Error) => terminal.error(`Pakshi: ${error.message}`));
    askUntil = Math.max(askUntil, Date.now() + patience);
  });
  const endClock = pakshi.keepClock();

  const [code] = await ended;
  watcher.close();
  endClock();
  await following;
  await pakshi.stop();
  return typeof code === "number" ? code : 1;
}
