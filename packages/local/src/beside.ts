import { readFile, writeFile } from "node:fs/promises";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { localProofHeader, noAddedModules } from "@repo/definition/hosting";
import { parseSiteDefinition } from "@repo/definition/schema";
import { untranslatedTexts } from "@repo/definition/texts";
import type { OutgoingEmail } from "@repo/definition/wire";

import { buildAddedModules, modulesOfSite } from "./added-modules.ts";
import { runtimeWorker, studioFiles, textsOfRuntime } from "./bundled-runtime.ts";
import { localKeyFile } from "./key-file.ts";
import { type LocalRuntime, type SiteDoor, startLocalRuntime } from "./runtime.ts";
import { secretsFile } from "./secrets.ts";
import { findShortRoutes } from "./short-routes.ts";
import { problemWithVisits } from "./visits.ts";

interface Development {
  readonly runtime: LocalRuntime;
  /** The modules that the site added, as this Runtime has them. */
  readonly added: string;
  /** Where visitors open the site. */
  readonly address: string;
  /** The definition that is live, as the site sent it. */
  definition: string;
  /** How many of the emails in the database are from before, or in the terminal already. */
  emailsSeen: number;
}

/** A server for development can start again, and the Runtime goes on. */
let current: Promise<Development> | undefined;

/** Both would work with the records of one of them, so this one must not go on. */
export class AnotherCopy extends Error {
  override readonly message =
    "Another copy of this app runs on this computer already, and this one would read and change its data. Cloudflare's tools find a Worker only by its name. Stop the other one first.";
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
  /** The names of the secrets that have a value here, or `null` if nobody knows. */
  readonly secrets: ReadonlySet<string> | null;
  /** Whether the pages are in `src/routes`, as TanStack Start has them. */
  readonly hasRoutes: boolean;
  /** What to do if the site has nothing for the Runtime, for an app that hasn't joined it yet. */
  readonly notJoined: string | null;
  /** The folder in which Cloudflare's tools list the Workers of this computer, if it isn't theirs. */
  readonly workersList?: string;
  readonly terminal: Terminal;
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
  { name, site, workersList }: Options,
  address: string,
  added: string,
): Promise<Development> {
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    added,
    studioFiles: studioFiles(),
    address,
    port: await lastPort(),
    storage: ".pakshi/data",
    sharedAs: name,
    ...(workersList !== undefined && { workersList }),
    site,
  });
  return { runtime, address, added, definition: "", emailsSeen: 0 };
}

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
 * The Runtime puts the site's address into emails, so it starts again if the site takes another port.
 * It does as well for other modules, because they are a part of it.
 */
async function startAt(options: Options, address: string, added?: string) {
  const running = await current;
  const next = added ?? running?.added ?? (await modulesAtFirst(options.root));
  if (running?.address === address && running.added === next) return running;
  await running?.runtime.stop();
  current = start(options, address, next);
  return current;
}

const describeEmail = ({ to, subject, text, attachments }: OutgoingEmail) =>
  `Email to ${to}\n  Subject: ${subject}\n${attachments.map(({ name }) => `  Attached: ${name}\n`).join("")}\n${text.replaceAll(/^(?=.)/gmu, "  ")}\n`;

/**
 * Runs Pakshi beside a site in development: the Runtime with its data in `.pakshi`, Studio, and the
 * jobs that are due.
 */
export async function runBeside(options: Options) {
  const { terminal } = options;
  let development = await startAt(options, options.address);

  let toldAboutSearch = false;
  async function makeLive(definition: SiteDefinition, text: string) {
    const { runtime } = development;
    await runtime.use(definition);
    if (!development.definition) development.emailsSeen = (await runtime.emails()).length;
    development.definition = text;
    if (definition.search && !toldAboutSearch)
      terminal.info(
        "  ➜  Search looks for words only on this computer. Once deployed, also for meaning.",
      );
    toldAboutSearch = definition.search !== undefined;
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
    await writeKey(runtime);
    await runtime.settle();
    const emails = await runtime.emails(development.emailsSeen);
    for (const email of emails) terminal.info(describeEmail(email), { timestamp: true });
    development.emailsSeen += emails.length;
  }

  let settling: Promise<unknown> | undefined;

  return {
    attempt,

    /** The Runtime starts again if this is another address. */
    async moveTo(address: string) {
      development = await startAt(options, address);
      await writeKey(development.runtime);
    },

    /**
     * Asks the site what it is now, and makes that live. `sources` are the files of the modules that
     * the site added. `null` if the site can't answer, because of a mistake in it or because it starts. After
     * `hasNewRuntime`, whoever still holds on to the one before has to find the new one.
     */
    async readDefinition() {
      const response = await development.runtime.askSite("/pakshi/definition");
      if (!response) return null;
      const text = await response.text();
      if (response.headers.get(localProofHeader) === "false") throw new AnotherCopy();
      if (response.status === 404 && options.notJoined !== null) throw new Error(options.notJoined);
      if (!response.ok) return null;
      const definition = parseSiteDefinition(text);
      const { code, sources } = await buildAddedModules(options.root, definition.modules);
      const hasNewRuntime = code !== development.added;
      if (hasNewRuntime) development = await startAt(options, development.address, code);
      if (text !== development.definition) await makeLive(definition, text);
      sayWhichAreMissing(definition.secrets);
      warnOnce(
        [
          ...untranslatedTexts(definition, await textsOfRuntime()),
          ...menusWithoutLanguage(definition),
          ...(options.hasRoutes ? await findShortRoutes(options.root, definition) : []),
        ].join("\n"),
      );
      return { sources, hasNewRuntime };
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

    stop: () => development.runtime.stop(),
  };
}
