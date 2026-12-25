import { once } from "node:events";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import type { OutgoingEmail, SiteDefinition } from "@repo/definition";
import type { Connect, ViteDevServer } from "vite";

import { studioFiles } from "./bundled-runtime.ts";
import { localKeyFile } from "./key-file.ts";
import { startLocalRuntime, type LocalRuntime } from "./runtime.ts";
import { secretsFile } from "./secrets.ts";

interface Development {
  readonly runtime: LocalRuntime;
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
  /** The Runtime Worker, built into one file. */
  readonly worker: string;
  readonly secret: string;
  /** What the site's binding calls the Runtime. */
  readonly name: string;
  /** The names of the secrets that have a value here. */
  readonly secrets: ReadonlySet<string>;
}

/** The port that Studio had here before, because a browser keeps its settings for each port. */
async function findPort() {
  try {
    const { url }: { url: string } = JSON.parse(await readFile(localKeyFile, "utf8"));
    const port = Number(new URL(url).port);
    const probe = createServer().listen(port, "127.0.0.1");
    await once(probe, "listening");
    probe.close();
    await once(probe, "close");
    return port;
  } catch {
    // The site is new, or something else uses that port. With 0, any free one.
    return 0;
  }
}

async function start({ worker, secret, name }: Options, address: string): Promise<Development> {
  const runtime = await startLocalRuntime({
    worker,
    studioFiles: studioFiles(),
    secret,
    address,
    port: await findPort(),
    storage: ".pakshi/data",
    sharedAs: name,
    async site(request) {
      return fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: await request.arrayBuffer(),
      });
    },
  });
  return { runtime, address, definition: "", emailsSeen: 0 };
}

let keyBefore = "";
/** Lets a command in another process reach the Runtime, such as `pakshi import --local`. */
async function writeKey({ url, deployerKey }: LocalRuntime) {
  const key = await deployerKey();
  if (key !== keyBefore)
    await writeFile(localKeyFile, JSON.stringify({ url, key }), { mode: 0o600 });
  keyBefore = key;
}

/** The Runtime puts the site's address into emails, so it starts again if Vite takes another port. */
async function startAt(options: Options, address: string) {
  const running = await current;
  if (running?.address === address) return running;
  await running?.runtime.stop();
  current = start(options, address);
  return current;
}

const describeEmail = ({ to, subject, text }: OutgoingEmail) =>
  `Email to ${to}\n  Subject: ${subject}\n\n${text.replaceAll(/^(?=.)/gmu, "  ")}\n`;

/**
 * Runs Pakshi beside Vite's server: the Runtime with its data in `.pakshi`, Studio, and the jobs
 * that are due. The site's definition is read again after every change.
 */
export async function develop(server: ViteDevServer, options: Options) {
  const { logger } = server.config;
  const { client, ssr } = server.environments;
  let development = await startAt(options, `http://localhost:${server.config.server.port}`);

  /** Why the Runtime refuses the site as it is now. */
  let refusal: string | undefined;
  const showRefusal = () => {
    if (refusal !== undefined)
      client.hot.send({ type: "error", err: { message: refusal, stack: "", plugin: "pakshi" } });
  };
  client.hot.on("vite:client:connect", showRefusal);

  let toldAboutSearch = false;
  async function readDefinition() {
    const response = await fetch(new URL("/pakshi/definition", development.address), {
      headers: { Authorization: `Bearer ${options.secret}` },
    });
    const text = await response.text();
    // Vite shows the error itself while the site can't start.
    if (!response.ok) return;
    const definition: SiteDefinition = JSON.parse(text);
    if (text !== development.definition) await makeLive(definition, text);
    sayWhichAreMissing(definition.secrets);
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
    const missing = secrets.filter((name) => !options.secrets.has(name));
    const lines = missing.map((name) => `  ${name}=...`).join("\n");
    if (lines && lines !== missingBefore)
      logger.warn(
        `The site reads secrets that have no value here. Write them into ${secretsFile}, which Git leaves out:\n${lines}`,
        { timestamp: true },
      );
    missingBefore = lines;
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

  let changes = 0;
  /** Until the last change of the site has loaded, and the Runtime knows its definition. */
  let loaded = Promise.resolve();
  async function load(before: Promise<void>) {
    changes += 1;
    const change = changes;
    await delay(100);
    await before;
    if (change !== changes) return;
    // Every file of the site runs again, because a handler registers with the site when it runs.
    ssr.hot.send({ type: "full-reload" });
    await useDefinition();
  }
  const siteChanged = () => {
    loaded = load(loaded);
  };

  /** While files are being saved, some of them are new and some are old, and the site can't run. */
  async function waitForSite({ url }: Connect.IncomingMessage) {
    let seen;
    while (url !== "/pakshi/definition" && seen !== loaded) {
      seen = loaded;
      await seen;
    }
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
    await useDefinition();
    clock = setInterval(() => {
      settling ??= attempt(settle).finally(() => {
        settling = undefined;
      });
    }, 1000);
    return server;
  };

  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    printUrls();
    logger.info(`  ➜  Studio:  ${development.runtime.studio}`);
  };

  return { siteChanged, waitForSite };
}
