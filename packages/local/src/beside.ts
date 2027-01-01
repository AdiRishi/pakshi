import { once } from "node:events";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { needsSearchIndex, type SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { localProofHeader, noAddedModules } from "@repo/definition/hosting";
import { parseSiteDefinition } from "@repo/definition/schema";
import { untranslatedTexts } from "@repo/definition/texts";
import type { OutgoingEmail } from "@repo/definition/wire";
import { createStaffClient } from "@repo/staff-client";
import type { Alias } from "vite";

import { buildAddedModules, definitionOf } from "./added-modules.ts";
import { runtimeWorker, studioFiles, textsOfRuntime } from "./bundled-runtime.ts";
import { localKeyFile } from "./key-file.ts";
import { localTax, type LocalTax } from "./local-tax.ts";
import { type LocalRuntime, type SiteDoor, startLocalRuntime } from "./runtime.ts";
import { secretsFile } from "./secrets.ts";
import { findShortRoutes } from "./short-routes.ts";
import { problemWithVisits } from "./visits.ts";

interface RuntimeFiles {
  readonly added: string;
  readonly tax: LocalTax;
}

interface Development {
  readonly runtime: LocalRuntime;
  keyBefore: string;
  readonly files: RuntimeFiles;
  /** Where visitors open the site. */
  readonly address: string;
  /** The definition that is live, as the site sent it. */
  definition: string;
  /** How many of the emails in the database are from before, or in the terminal already. */
  emailsSeen: number;
  /** What the Runtime couldn't start with, so this one runs with the files from before. */
  readonly refused?: { readonly files: RuntimeFiles; readonly problem: Error };
}

/** Vite can restart one site while the other sites in this process keep running. */
const byRoot = new Map<string, Promise<Development>>();

/** Both would work with the records of one of them, so this one must not go on. */
class AnotherCopy extends Error {
  constructor(pid?: number) {
    super(
      pid
        ? `Another copy of this app runs as process ${pid} and holds the local database in .pakshi/data. Press Ctrl+C in its terminal or run \`kill ${pid}\`, then start this app again.`
        : "Another copy of this app runs on this computer already, and this one would read and change its data. Cloudflare's tools find a Worker only by its name. Stop the other one first.",
    );
  }
}

/** Where it says something, as Vite does. */
export interface Terminal {
  readonly info: (line: string, options?: { readonly timestamp?: boolean }) => void;
  readonly warn: Terminal["info"];
  readonly error: Terminal["info"];
}

interface Options {
  /** The folder of the site. */
  readonly root: string;
  /** What the site's binding calls the Runtime. */
  readonly name: string;
  /** How the Runtime reaches the site. */
  readonly site: SiteDoor;
  /** Where visitors open it. */
  readonly address: string;
  /** Values from .dev.vars, or `null` when the app manages its own secrets. */
  readonly secrets: ReadonlyMap<string, string> | null;
  readonly alias?: readonly Alias[];
  /** Whether the pages are in `src/routes`, as TanStack Start has them. */
  readonly hasRoutes: boolean;
  /** What to do if the site has nothing for the Runtime, for an app that hasn't joined it yet. */
  readonly notJoined: string | null;
  /** The folder in which Cloudflare's tools list the Workers of this computer, if it isn't theirs. */
  readonly workersList?: string;
  readonly terminal: Terminal;
}

/** Whether the list has a Worker of this name that still runs. One that was killed can stand there too. */
async function isRunning(workersList: string, name: string) {
  const file = await readFile(join(workersList, name), "utf8").catch(() => null);
  if (file === null) return false;
  // SAFETY: Cloudflare's tools write this file. Without an address it is one of another version.
  const { debugPortAddress } = JSON.parse(file) as { readonly debugPortAddress?: string };
  if (debugPortAddress === undefined) return false;
  const { hostname, port } = new URL(`http://${debugPortAddress}`);
  return isListening(hostname, Number(port));
}

async function isListening(hostname: string, port: number) {
  const socket = connect(port, hostname);
  const isThere = await once(socket, "connect").then(
    () => true,
    () => false,
  );
  socket.destroy();
  return isThere;
}

function isAlive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The port that Studio had here before, because a browser keeps its settings for each port. */
async function lastPort({ root, workersList, name }: Options) {
  let previous: unknown;
  try {
    previous = JSON.parse(await readFile(join(root, localKeyFile), "utf8"));
  } catch {
    // There is no file before the first start or while it is being written.
  }
  let port: number | undefined;
  if (
    previous instanceof Object &&
    "root" in previous &&
    previous.root === root &&
    "url" in previous &&
    typeof previous.url === "string"
  ) {
    port = Number(URL.parse(previous.url)?.port);
    if (
      port &&
      "pid" in previous &&
      typeof previous.pid === "number" &&
      isAlive(previous.pid) &&
      (await isListening("127.0.0.1", port))
    )
      throw new AnotherCopy(previous.pid);
  }
  if (workersList && (await isRunning(workersList, name))) throw new AnotherCopy();
  return port || undefined;
}

async function start(options: Options, address: string, files: RuntimeFiles): Promise<Development> {
  const { root, name, site, workersList } = options;
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    ...files,
    studioFiles: studioFiles(),
    address,
    port: await lastPort(options),
    storage: join(root, ".pakshi/data"),
    sharedAs: name,
    ...(workersList !== undefined && { workersList }),
    site,
  });
  return { runtime, address, files, keyBefore: "", definition: "", emailsSeen: 0 };
}

async function buildRuntime({ root, secrets, alias }: Options, definition: SiteDefinition) {
  const { code: added, sources } = await buildAddedModules(root, definition);
  const tax = await localTax(root, definition, secrets, alias);
  return { files: { added, tax }, sources };
}

/** A site with a mistake in it has no modules yet. Whoever reads its definition says what is wrong. */
async function filesAtFirst(options: Options): Promise<RuntimeFiles> {
  try {
    const definition = await definitionOf(options.root, options.alias);
    return (await buildRuntime(options, definition)).files;
  } catch {
    return { added: noAddedModules, tax: undefined };
  }
}

const problemWith = (files: RuntimeFiles, { refused }: Development) =>
  refused && isDeepStrictEqual(refused.files, files) ? refused.problem : undefined;

/** Node loads a module that workerd can refuse, such as one that makes a random ID while it loads. */
async function startAgain(
  options: Options,
  before: Development,
  files: RuntimeFiles,
  cause: unknown,
) {
  const { address, definition, emailsSeen } = before;
  const why = cause instanceof Error ? cause.message : String(cause);
  const problem = new Error(`The Runtime can't start with what src/site.ts adds. ${why}`, {
    cause,
  });
  // The database in .pakshi still has this definition as the live one.
  return {
    ...(await start(options, address, before.files)),
    definition,
    emailsSeen,
    refused: { files, problem },
  };
}

/** The address goes into emails. The modules and calculator settings go into the Workers. */
async function startAt(options: Options, address: string, files?: RuntimeFiles) {
  const running = await byRoot.get(options.root);
  const next = files ?? running?.files ?? (await filesAtFirst(options));
  if (
    running?.address === address &&
    (isDeepStrictEqual(running.files, next) || problemWith(next, running))
  )
    return running;
  // Both would use the same port and database, so the one before can't wait until the next one runs.
  await running?.runtime.stop();
  const current = start(options, address, next).catch((cause: unknown) => {
    if (running?.address !== address) throw cause;
    return startAgain(options, running, next, cause);
  });
  byRoot.set(options.root, current);
  return current;
}

const describeEmail = ({ to, subject, text, attachments }: OutgoingEmail) =>
  `Email to ${to}\n  Subject: ${subject}\n${attachments.map(({ name }) => `  Attached: ${name}\n`).join("")}\n${text.replaceAll(/^(?=.)/gmu, "  ")}\n`;

async function beforeSelling(runtime: LocalRuntime, terminal: Terminal) {
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const deliveries = await staff.call("shop.deliveries", {});
  if (!deliveries.length)
    terminal.info(
      "  ➜  Add a way to deliver or collect orders in Studio under Settings, Delivery.",
    );
  const first = async (show: "low" | "all") =>
    (await staff.call("stock.list", { show, search: null, cursor: null, limit: 1 })).items[0];
  // The low stock list puts uncounted variants first.
  const low = await first("low");
  if (low && !low.isCounted)
    terminal.info(
      "  ➜  Some stock is uncounted. Count it in Studio under Inventory before buyers can order it.",
    );
  else if (!low && !(await first("all")))
    terminal.info(
      "  ➜  Publish a product in Studio and count its stock under Inventory before buyers can order it.",
    );
}

/**
 * Runs Pakshi beside a site in development: the Runtime with its data in `.pakshi`, Studio, and the
 * jobs that are due.
 */
export async function runBeside(project: Options) {
  const options = { ...project, root: await realpath(project.root) };
  const { terminal } = options;
  // Vite keeps the port it actually bound across restarts, even if the configured port was busy.
  let development = await (byRoot.get(options.root) ?? startAt(options, options.address));

  /** Lets a command in another process reach the Runtime, such as `pakshi import --local`. */
  async function writeKey(current: Development) {
    const { url, deployerKey } = current.runtime;
    const key = await deployerKey();
    if (key === current.keyBefore) return;
    const file = join(options.root, localKeyFile);
    await writeFile(file, JSON.stringify({ root: options.root, url, key, pid: process.pid }), {
      mode: 0o600,
    });
    current.keyBefore = key;
  }

  let toldAboutSearch = false;
  let toldAboutShop = false;
  async function makeLive(definition: SiteDefinition, text: string) {
    const { runtime } = development;
    await runtime.use(definition);
    if (!development.definition) {
      development.emailsSeen = (await runtime.emails()).length;
      if (
        Object.values(definition.collections).some(
          ({ made, indexes }) => made === "records" && !indexes?.length,
        )
      )
        terminal.info(
          "  ➜  If a filter is slow, add its fields to the collection's indexes in src/site.ts.",
        );
      terminal.info(
        "  ➜  Read local emails in this terminal. Pakshi prints them here without sending them.",
      );
    }
    development.definition = text;
    if (definition.shop && !toldAboutShop) await beforeSelling(runtime, terminal);
    toldAboutShop = definition.shop !== undefined;
    const semantic = needsSearchIndex(definition);
    if (semantic && !toldAboutSearch)
      terminal.info(
        "  ➜  Semantic search needs a live deployment. Hybrid search uses local words here.",
      );
    toldAboutSearch = semantic;
  }

  let missingBefore = "";
  function sayWhichAreMissing(secrets: readonly string[]) {
    const missing = secrets.filter((name) => options.secrets?.has(name) === false);
    const lines = missing.map((name) => `  ${name}=...`).join("\n");
    if (lines && lines !== missingBefore)
      terminal.warn(
        `The site reads secrets that have no value here. Write them into ${secretsFile}, which Git leaves out:\n${lines}`,
        { timestamp: true },
      );
    missingBefore = lines;
  }

  let saidBefore = "";
  /** What only some of the languages of the site have, and routes that lose pages. */
  function warnOnce(lines: string) {
    if (lines && lines !== saidBefore) terminal.warn(lines, { timestamp: true });
    saidBefore = lines;
  }

  /** Says in the terminal why something failed, and returns that. */
  async function attempt(work: () => Promise<void>) {
    try {
      await work();
      return undefined;
    } catch (error) {
      if (error instanceof AnotherCopy) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      terminal.error(`Pakshi: ${reason}`, { timestamp: true });
      return reason;
    }
  }

  /** Runs what is due, and shows the emails that this sent, because nobody receives them. */
  async function settle() {
    if (!development.definition) return;
    const { runtime } = development;
    await writeKey(development);
    await runtime.settle();
    const emails = await runtime.emails(development.emailsSeen);
    for (const email of emails) terminal.info(describeEmail(email), { timestamp: true });
    development.emailsSeen += emails.length;
  }

  let settling: Promise<unknown> | undefined;

  return {
    attempt,

    async moveTo(address: string) {
      const moved = development.address !== address;
      if (moved) development = await startAt(options, address);
      await writeKey(development);
      return moved;
    },

    /**
     * Asks the site what it is now, and makes that live. `sources` are the files of the modules that
     * the site added. `null` if the site can't answer. On `"reconnect"` the site needs to find the Runtime again.
     * With a `problem`, the definition from before stays live.
     */
    async readDefinition({ reconnectIfUnavailable = false } = {}) {
      const response = await development.runtime.askSite("/pakshi/definition");
      if (!response) return null;
      const text = await response.text();
      const proof = response.headers.get(localProofHeader);
      if (proof === "false") throw new AnotherCopy();
      if (proof === "unavailable" && reconnectIfUnavailable) return "reconnect";
      if (response.status === 404 && options.notJoined !== null) throw new Error(options.notJoined);
      if (!response.ok) return null;
      const definition = parseSiteDefinition(text);
      const { files, sources } = await buildRuntime(options, definition);
      const current = await startAt(options, development.address, files);
      const hasNewRuntime = development !== current;
      development = current;
      const problem = problemWith(files, current);
      if (problem) return hasNewRuntime ? "reconnect" : { sources, problem };
      if (text !== development.definition) await makeLive(definition, text);
      sayWhichAreMissing(definition.secrets);
      warnOnce(
        [
          ...untranslatedTexts(definition, await textsOfRuntime()),
          ...menusWithoutLanguage(definition),
          ...(options.hasRoutes ? await findShortRoutes(options.root, definition) : []),
        ].join("\n"),
      );
      return hasNewRuntime ? "reconnect" : { sources };
    },

    /** Does each second what is due. It gives back what ends that. */
    keepClock() {
      const clock = setInterval(() => {
        settling ??= attempt(settle).finally(() => {
          settling = undefined;
        });
      }, 1000);
      return () => clearInterval(clock);
    },

    /** For an app that somebody else has set up. */
    async checkVisits() {
      if (!development.definition) return;
      const problem = await problemWithVisits(development.address, development.runtime.proof);
      if (problem !== null) terminal.warn(problem);
    },

    sayWhereStudioIs: () => terminal.info(`  ➜  Studio:  ${development.runtime.studio}`),

    stop: () => {
      byRoot.delete(options.root);
      return development.runtime.stop();
    },
  };
}
