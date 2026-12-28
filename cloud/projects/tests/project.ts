import { createHash } from "node:crypto";

import { type SiteDefinition, siteFormat } from "@repo/definition";
import { noAddedModules } from "@repo/definition/hosting";
import { packBuild, runtimeBuildOf, type SiteBuild } from "@repo/deploy";
import { accountId, dyingConnection, liveModulesOf, runtimeCode } from "@repo/testing/cloudflare";
import * as Schema from "effect/Schema";

import { openEngine, type Outcome, type Wish } from "../src/index.ts";
import { bindingsOver, bringAlong } from "./bindings.ts";
import { fakeCloud, type FakeCloud, scriptOf } from "./fake-cloud.ts";
import { installation } from "./installation.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "Walks",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** A site whose home page says `page`, with scripts that have the page's name in their own. */
export function siteOf(
  page: string,
  change: Partial<SiteDefinition> = {},
  { flags = ["nodejs_compat"], scripts = 1, added = noAddedModules } = {},
): SiteBuild {
  return {
    definition: { ...definition, ...change },
    fingerprint: page,
    main: "index.js",
    modules: [
      {
        name: "index.js",
        content_type: "application/javascript+module",
        content_base64: Buffer.from(page).toString("base64"),
      },
    ],
    compatibility: { date: "2026-12-01", flags },
    assets: Array.from({ length: scripts }, (_, index) => {
      const name = index ? `${page}-${index}` : page;
      const bytes = Buffer.from(`the script of ${name}`);
      return {
        path: `/assets/${name}.js`,
        hash: createHash("sha256").update(bytes).digest("hex").slice(0, 32),
        size: bytes.byteLength,
        bytes,
      };
    }),
    added,
  };
}
/** The same as the platform gets it. */
export const buildOf = (...site: Parameters<typeof siteOf>) => packBuild(siteOf(...site));
type Build = ReturnType<typeof buildOf>;

const Page = Schema.Struct({
  page: Schema.String,
  release: Schema.Int,
  secrets: Schema.Record(Schema.String, Schema.String),
  trusted: Schema.Boolean,
});

/** What a home page says, or `null` if there is none. */
export const readPage = async (response: Response) =>
  response.ok ? Schema.decodeUnknownSync(Page)(await response.json()) : null;

export const runtimeOf = (note: string) =>
  runtimeBuildOf("1.0.0", runtimeCode(note), [
    { name: "studio/index.html", bytes: Buffer.from(`Studio of ${note}`) },
    { name: `studio/assets/${note}.js`, bytes: Buffer.from(note) },
  ]);

export type Engine = ReturnType<typeof openEngine>;

/** The project "walks", and what the Cloud site does with it. */
export async function openWalks(account: FakeCloud = fakeCloud(), id = "walks-id", name = "walks") {
  const project = { id, name };
  let settings = installation;
  const cloudWith = (fetch: typeof globalThis.fetch, note = "first") =>
    openEngine({
      installation: settings,
      account: accountId,
      token: account.token,
      ...bindingsOver(fetch),
      runtime: bringAlong(runtimeOf(note)),
      fetch,
      clock: account.clock,
    });
  let cloud = cloudWith(account.fetch);
  // Each one stores its own.
  await cloud.listRuntimes();
  await cloudWith(account.fetch, "second").listRuntimes();
  let wanted: Wish | null = null;
  let known = 0;
  /** What the Cloud site has written down for the project. */
  const record = {
    wanted: async () => wanted && { ...wanted, known },
    noteRelease: async (release: number) => void (known = release),
  };
  const converge = () => cloud.converge(project, record);

  /** Uploads what is missing, and says what was. */
  async function upload({ manifest, files }: Build, needed: readonly string[] = []) {
    const offer = foundBy(await cloud.offerBuild(project, manifest, needed));
    for (const { hash } of offer.missing)
      account.putObject(`projects/${id}/files/${hash}`, new Uint8Array(files.get(hash) ?? []));
    return { build: offer.build, missing: offer.missing };
  }
  async function wantBuild(build: Build, runtime = "first") {
    const uploaded = await upload(build);
    wanted = {
      state: "online",
      build: uploaded.build,
      runtime: runtimeOf(runtime).version,
      domain: null,
      visitors: "oceania",
    };
    return wanted;
  }

  return {
    account,
    project,
    get cloud() {
      return cloud;
    },
    useVisits(worker: string | null) {
      settings = { ...settings, visitsWorker: worker };
      cloud = cloudWith(account.fetch);
    },
    approveRuntimeAdditions(...hashes: string[]) {
      settings = { ...settings, approvedRuntimeAdditions: hashes };
      cloud = cloudWith(account.fetch);
    },
    cloudWith,
    converge,
    record,
    /** The record as it was before some releases, as after a restore of the Cloud site. */
    forgetReleases: (last: number) => void (known = last),
    upload,
    wantBuild,
    wanted: () => {
      if (!wanted) throw new Error("Nothing is wanted.");
      return { ...wanted, known };
    },
    want: (next: Wish | null) => {
      wanted = next;
    },
    /** The project has been offline for a week, and its data goes now. */
    async wantGone() {
      wanted = { state: "offline", goesAt: 1 };
      await converge();
      wanted = { state: "deleted", goesAt: 1 };
    },
    /** An earlier build, as for a rollback. */
    wantAgain: (build: string) => {
      if (wanted?.state === "online") wanted = { ...wanted, build };
    },
    /** Sets the proof in the DNS, and connects a domain as its owner. */
    async connect(hostname: string) {
      const domain = { hostname, proof: `of-${project.name}` };
      const { records } = foundBy(await cloud.domainRecords(project, domain));
      account.texts.set(records.proof.name, records.proof.value);
      return cloud.setDomain(project, domain);
    },
    /** Gives the wanted build another main address. */
    wantDomain: (domain: string) => {
      if (wanted?.state === "online") wanted = { ...wanted, domain };
    },
    deploy: async (build: Build, runtime?: string) => {
      await wantBuild(build, runtime);
      return converge();
    },
    /** Runs `converge`, or other work, until its process dies at one request. `false` if it was done before. */
    async dieAt(
      at: number,
      applied: boolean,
      work = (dying: Engine, _fetch: typeof globalThis.fetch): Promise<object> =>
        dying.converge(project, record),
    ) {
      const { fetch, died } = dyingConnection(account.fetch, at, applied);
      return Promise.race([died.then(() => true), work(cloudWith(fetch), fetch).then(() => false)]);
    },
    /** By then, nobody waits any more for a run that died. */
    forgetTheDead: () => account.wait("61 seconds"),
    /** The home page, or `null` if there is none. */
    page: async () => readPage(account.visit(name)),
    /** Asks the project's Runtime at its own address. */
    askRuntime: (path: string, init?: RequestInit) =>
      account.fetch(`https://${name}--studio.sites.example${path}`, init),
    /** What the live Runtime is bound to under a name. */
    boundTo: (name: string) =>
      account.scripts
        .get(scriptOf.runtime(project.name))
        ?.bindings.find((binding) => binding.name === name),
    /** The file with the modules of the project's site, beside the version that visitors get. */
    addedModules() {
      const script = account.scripts.get(scriptOf.runtime(project.name));
      const [database] = account.databases.values();
      return script && database && liveModulesOf(script, database);
    },
    /** The version of the Runtime that connected the payment companies last. */
    connectedBy: () => [...account.databases.values()][0]?.activatedBy,
    /** The release that Studio and jobs follow. */
    activated: () => [...account.databases.values()][0]?.live,
  };
}

/** What a method found, if nothing kept it from that. */
export function foundBy<Found>(outcome: Outcome<Found>) {
  if (outcome.status !== "done") throw new Error(outcome.reason);
  return outcome;
}

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
