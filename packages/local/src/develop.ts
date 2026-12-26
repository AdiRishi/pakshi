import { readFile, writeFile } from "node:fs/promises";
import { get, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { localProofHeader, noAddedModules } from "@repo/definition/hosting";
import { untranslatedTexts } from "@repo/definition/texts";
import type { OutgoingEmail } from "@repo/definition/wire";
import type { Connect, EnvironmentModuleNode, HotPayload, ViteDevServer } from "vite";

import { buildAddedModules, modulesOfSite } from "./added-modules.ts";
import { studioFiles, textsOfRuntime } from "./bundled-runtime.ts";
import { localKeyFile } from "./key-file.ts";
import { startLocalRuntime, type LocalRuntime } from "./runtime.ts";
import { secretsFile } from "./secrets.ts";
import { findShortRoutes } from "./short-routes.ts";

interface Development {
  readonly runtime: LocalRuntime;
  /** The modules that the site added, as this Runtime has them. */
  readonly added: string;
  /** Where Vite serves the site. */
  readonly address: string;
  /** The definition that is live, as the site sent it. */
  definition: string;
  /** How many of the emails in the database are from before, or in the terminal already. */
  emailsSeen: number;
}

/** Vite makes a new server when its configuration changes, and the Runtime goes on. */
let current: Promise<Development> | undefined;

interface Options {
  /** The folder of the site. */
  readonly root: string;
  /** The Runtime Worker, built into one file. */
  readonly worker: string;
  /** What the site's binding calls the Runtime. */
  readonly name: string;
  /** The names of the secrets that have a value here, or `null` if nobody knows. */
  readonly secrets: ReadonlySet<string> | null;
  /** The app was there before Pakshi. It has a Worker of its own, and prints its addresses itself. */
  readonly isApp: boolean;
  /** Whether the pages are in `src/routes`, as TanStack Start has them. */
  readonly hasRoutes: boolean;
}

/** The port that Studio had here before, because a browser keeps its settings for each port. */
async function lastPort() {
  try {
    const { url }: { url: string } = JSON.parse(await readFile(localKeyFile, "utf8"));
    return Number(new URL(url).port);
  } catch {
    // The site is new.
    return undefined;
  }
}

async function start(
  { worker, name }: Options,
  address: string,
  added: string,
): Promise<Development> {
  const runtime = await startLocalRuntime({
    worker,
    added,
    studioFiles: studioFiles(),
    address,
    port: await lastPort(),
    storage: ".pakshi/data",
    sharedAs: name,
    async site(request, proof) {
      return fetch(request.url, {
        method: request.method,
        headers: [...request.headers, ...Object.entries(proof)],
        body: await request.arrayBuffer(),
      });
    },
  });
  return { runtime, address, added, definition: "", emailsSeen: 0 };
}

/**
 * A request can load files. If it did that during a reload, a file of the old load would register its
 * handlers with the site of the new one. After a second it's only a stream that stays open.
 */
const longestWait = () => delay(1000);

let keyBefore = "";
/** Lets a command in another process reach the Runtime, such as `pakshi import --local`. */
async function writeKey({ url, deployerKey }: LocalRuntime) {
  const key = await deployerKey();
  if (key !== keyBefore)
    await writeFile(localKeyFile, JSON.stringify({ url, key }), { mode: 0o600 });
  keyBefore = key;
}

/** A site with a mistake in it has no modules yet. Whoever reads its definition says what is wrong. */
const modulesAtFirst = (root: string) =>
  modulesOfSite(root).then(
    ({ code }) => code,
    () => noAddedModules,
  );

/**
 * The Runtime puts the site's address into emails, so it starts again if Vite takes another port. It
 * does as well for other modules, because they are a part of it.
 */
async function startAt(options: Options, address: string, added?: string) {
  const running = await current;
  const next = added ?? running?.added ?? (await modulesAtFirst(options.root));
  if (running?.address === address && running.added === next) return running;
  await running?.runtime.stop();
  current = start(options, address, next);
  return current;
}

/** Older ones keep the list of the Workers on this computer in another form, and don't find the Runtime. */
const oldestPlugin = "1.67";
const notJoined = (runtime: string) =>
  `The app doesn't answer for Pakshi yet. Three things have to be there. The file of its Worker exports withPakshi({ fetch }), with withPakshi of "./pakshi.gen". The Worker has the binding PAKSHI to the service "${runtime}". And @cloudflare/vite-plugin is ${oldestPlugin} or newer.`;

const notHere = `NODE_ENV is "${process.env.NODE_ENV}" here. The app then takes itself for one online, and lets no local Runtime in. Start it without NODE_ENV, or with "development".`;
const anotherCopy =
  "Another copy of this app runs on this computer already, and this one would read and change its data. Cloudflare's tools find a Worker only by its name. Stop the other one first.";

const swallowed = `Cloudflare answers a visit to a page below /pakshi/ with the app's own index.html, because of not_found_handling. So nobody could sign in or pay there. Let the Worker answer first, in the "assets" of its configuration, and name every address there that your Worker answers today:
  "run_worker_first": ["/pakshi/*", "/api/*"]
Without the others, they would get index.html too.`;

/** Opens the definition as a browser opens a page. `fetch` can't say that it does. */
async function opensInBrowser(address: string, proof: LocalRuntime["proof"]) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const headers = { ...proof, Accept: "text/html", "Sec-Fetch-Mode": "navigate" };
  get(new URL("/pakshi/definition", address), { headers }, (answer) => {
    answer.resume();
    resolve(answer.headers["content-type"] ?? "");
  }).on("error", reject);
  return !(await promise).startsWith("text/html");
}

const describeEmail = ({ to, subject, text, attachments }: OutgoingEmail) =>
  `Email to ${to}\n  Subject: ${subject}\n${attachments.map(({ name }) => `  Attached: ${name}\n`).join("")}\n${text.replaceAll(/^(?=.)/gmu, "  ")}\n`;

/**
 * Runs Pakshi beside Vite's server: the Runtime with its data in `.pakshi`, Studio, and the jobs
 * that are due. The site's definition is read again after every change.
 */
export async function develop(server: ViteDevServer, options: Options) {
  if (options.isApp && process.env.NODE_ENV !== "development") throw new Error(notHere);
  const { logger } = server.config;
  const { client } = server.environments;
  /** Where the site's code runs. An app can call it as it likes. */
  const workers = Object.values(server.environments).filter(
    ({ config }) => config.consumer === "server",
  );
  let development = await startAt(options, `http://localhost:${server.config.server.port}`);

  /** Why the Runtime refuses the site as it is now. */
  let refusal: string | undefined;
  const showRefusal = () => {
    if (refusal !== undefined)
      client.hot.send({ type: "error", err: { message: refusal, stack: "", plugin: "pakshi" } });
  };
  client.hot.on("vite:client:connect", showRefusal);

  /** The files of the modules that the site added. Vite doesn't know them, because the site has no part in them. */
  let sourcesOfModules: ReadonlySet<string> = new Set();
  server.watcher.on("change", (file) => {
    if (sourcesOfModules.has(file)) siteChanged([]);
  });

  let toldAboutSearch = false;
  async function readDefinition() {
    const response = await fetch(new URL("/pakshi/definition", development.address), {
      headers: development.runtime.proof,
    });
    const text = await response.text();
    if (options.isApp && response.status === 404)
      throw new Error(
        response.headers.get(localProofHeader) === "false" ? anotherCopy : notJoined(options.name),
      );
    // Vite shows the error itself while the site can't start.
    if (!response.ok) return;
    const definition: SiteDefinition = JSON.parse(text);
    const { code, sources } = await buildAddedModules(options.root, definition.modules);
    server.watcher.add([...sources]);
    sourcesOfModules = new Set(sources);
    if (code !== development.added) {
      development = await startAt(options, development.address, code);
      // The site's Worker holds on to the Runtime that it found first.
      await server.restart();
      return;
    }
    if (text !== development.definition) await makeLive(definition, text);
    sayWhichAreMissing(definition.secrets);
    warnOnce(
      [
        ...untranslatedTexts(definition, await textsOfRuntime()),
        ...menusWithoutLanguage(definition),
        ...(options.hasRoutes ? await findShortRoutes(options.root, definition) : []),
      ].join("\n"),
    );
    if (refusal !== undefined) client.hot.send({ type: "full-reload" });
    refusal = undefined;
  }

  async function makeLive(definition: SiteDefinition, text: string) {
    const { runtime } = development;
    await runtime.use(definition);
    if (!development.definition) development.emailsSeen = (await runtime.emails()).length;
    development.definition = text;
    if (definition.search && !toldAboutSearch)
      logger.info(
        "  ➜  Search looks for words only on this computer. Once deployed, also for meaning.",
      );
    toldAboutSearch = definition.search !== undefined;
  }

  let missingBefore = "";
  function sayWhichAreMissing(secrets: readonly string[]) {
    const missing = secrets.filter((name) => options.secrets?.has(name) === false);
    const lines = missing.map((name) => `  ${name}=...`).join("\n");
    if (lines && lines !== missingBefore)
      logger.warn(
        `The site reads secrets that have no value here. Write them into ${secretsFile}, which Git leaves out:\n${lines}`,
        { timestamp: true },
      );
    missingBefore = lines;
  }

  let saidBefore = "";
  /** What only some of the languages of the site have, and routes that lose pages. */
  function warnOnce(lines: string) {
    if (lines && lines !== saidBefore) logger.warn(lines, { timestamp: true });
    saidBefore = lines;
  }

  /** Says in the terminal why something failed, and returns that. */
  async function attempt(work: () => Promise<void>) {
    try {
      await work();
      return undefined;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.error(`Pakshi: ${reason}`, { timestamp: true });
      return reason;
    }
  }

  async function useDefinition() {
    const reason = await attempt(readDefinition);
    if (reason === undefined) return;
    refusal = `${reason}\nUntil this is fixed, Pakshi and Studio go on with src/site.ts as it was before.`;
    showRefusal();
  }

  /** Runs what is due, and shows the emails that this sent, because nobody receives them. */
  async function settle() {
    if (!development.definition) return;
    const { runtime } = development;
    await writeKey(runtime);
    await runtime.settle();
    const emails = await runtime.emails(development.emailsSeen);
    for (const email of emails) logger.info(describeEmail(email), { timestamp: true });
    development.emailsSeen += emails.length;
  }

  /** Requests that the site is working on, until the browser has the whole answer. */
  const answering = new Set<Promise<void>>();

  const changedModules = new Set<EnvironmentModuleNode>();
  let changes = 0;
  /** Until the last change of the site has loaded, and the Runtime knows its definition. */
  let loaded = Promise.resolve();
  async function load(before: Promise<void>) {
    changes += 1;
    const change = changes;
    await delay(100);
    await before;
    if (change !== changes) return;
    await Promise.race([Promise.all(answering), longestWait()]);
    // Vite doesn't hear of a file that is saved twice within 50 milliseconds, and may have read the first.
    for (const module of changedModules)
      for (const { moduleGraph } of workers) moduleGraph.invalidateModule(module);
    changedModules.clear();
    // Every file of the site runs again, because a handler registers with the site when it runs.
    for (const reload of reloads) reload();
    await useDefinition();
  }
  const siteChanged = (modules: readonly EnvironmentModuleNode[]) => {
    for (const module of modules) changedModules.add(module);
    loaded = load(loaded);
  };

  const reloads = workers.map(({ hot }) => {
    const send = hot.send.bind(hot);
    /** Vite asks for a reload itself when it finds a new package, and that has to wait as well. */
    hot.send = (message: HotPayload | string, data?: Parameters<typeof send>[1]) => {
      if (!(message instanceof Object)) send(message, data);
      else if (message.type === "full-reload") siteChanged([]);
      else send(message);
    };
    return () => send({ type: "full-reload" });
  });

  async function waitForChanges() {
    let seen;
    while (seen !== loaded) {
      seen = loaded;
      await seen;
    }
  }
  /** While files are being saved, some of them are new and some are old, and the site can't run. */
  async function waitForSite({ url }: Connect.IncomingMessage, response: ServerResponse) {
    if (url !== "/pakshi/definition") await waitForChanges();
    // A browser can give up while it waits.
    if (response.destroyed) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    answering.add(promise);
    response.once("close", () => {
      answering.delete(promise);
      resolve();
    });
  }

  let settling: Promise<unknown> | undefined;
  let clock: NodeJS.Timeout | undefined;
  const { httpServer } = server;
  httpServer?.once("close", () => clearInterval(clock));

  const listen = server.listen.bind(server);
  /** Vite prints the addresses after this, so by then they have to answer. */
  server.listen = async (...args) => {
    await listen(...args);
    if (!httpServer) return server;
    // SAFETY: Vite listens on a port, and only a socket file gives a string here.
    const { port } = httpServer.address() as AddressInfo;
    development = await startAt(options, `http://localhost:${port}`);
    await writeKey(development.runtime);
    loaded = useDefinition();
    await waitForChanges();
    if (refusal?.startsWith(anotherCopy)) throw new Error(anotherCopy);
    if (options.isApp && development.definition) {
      const { address, runtime } = development;
      if (!(await opensInBrowser(address, runtime.proof))) logger.warn(swallowed);
    }
    if (options.isApp) printStudio();
    clock = setInterval(() => {
      settling ??= attempt(settle).finally(() => {
        settling = undefined;
      });
    }, 1000);
    return server;
  };

  const printStudio = () => logger.info(`  ➜  Studio:  ${development.runtime.studio}`);
  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    printUrls();
    if (!options.isApp) printStudio();
  };

  return { siteChanged, waitForSite };
}
