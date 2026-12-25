import { writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";

import type { OutgoingEmail, SiteDefinition } from "@repo/definition";
import type { ViteDevServer } from "vite";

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

async function start({ worker, secret, name }: Options, address: string): Promise<Development> {
  const runtime = await startLocalRuntime({
    worker,
    studioFiles: studioFiles(),
    secret,
    address,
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
  const { port: wanted } = server.config.server;
  let development = await startAt(options, `http://localhost:${wanted}`);
  const { logger } = server.config;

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

  let keyBefore = "";
  /** Lets a command in another process reach the Runtime, such as `pakshi import --local`. */
  async function writeKey({ url, deployerKey }: LocalRuntime) {
    const key = await deployerKey();
    if (key !== keyBefore)
      await writeFile(localKeyFile, JSON.stringify({ url, key }), { mode: 0o600 });
    keyBefore = key;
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

  let work = Promise.resolve();
  /** One thing after the other, so that an older definition can't replace a newer one. */
  const enqueue = (next: () => Promise<void>) => {
    const last = work;
    work = (async () => {
      await last;
      try {
        await next();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logger.error(`Pakshi: ${reason}`, { timestamp: true });
      }
    })();
  };

  const { httpServer } = server;
  let changed: NodeJS.Timeout | undefined;
  server.watcher.on("all", () => {
    if (!httpServer?.listening) return;
    clearTimeout(changed);
    changed = setTimeout(() => enqueue(readDefinition), 100);
  });

  let clock: NodeJS.Timeout | undefined;
  httpServer?.once("listening", () => {
    // SAFETY: Vite listens on a port, and only a socket file gives a string here.
    const { port } = httpServer.address() as AddressInfo;
    enqueue(async () => {
      development = await startAt(options, `http://localhost:${port}`);
    });
    enqueue(readDefinition);
    clock = setInterval(() => enqueue(settle), 1000);
  });
  httpServer?.once("close", () => clearInterval(clock));

  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    printUrls();
    logger.info(`  ➜  Studio:  ${development.runtime.studio}`);
  };
}
