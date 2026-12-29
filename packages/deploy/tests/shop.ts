import * as NodeServices from "@effect/platform-node/NodeServices";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { noAddedModules, type Place } from "@repo/definition/hosting";
import {
  accountId,
  fakeAccount,
  liveModulesOf,
  liveRuntimeOf,
  runtimeCode,
  type FakeAccount,
} from "@repo/testing/cloudflare";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { moduleOf } from "../src/build/files.ts";
import { fingerprint } from "../src/build/fingerprint.ts";
import {
  Account,
  addDomain,
  backUp,
  Cloudflare,
  Credentials,
  deleteSecret,
  deploySite,
  destroySite,
  findOwned,
  findWarnings,
  openToBackUp,
  linkForOwner,
  listSecrets,
  openLiveRuntime,
  type Deployment,
  planDeployment,
  readFailures,
  readRequest,
  readStatus,
  removeDomain,
  restoreSite,
  rewindSite,
  rollBack,
  runtimeBuildOf,
  renewKey,
  setSecret,
  type SiteBuild,
} from "../src/index.ts";
import { AskHostname } from "../src/site/asking/ask-hostname.ts";

/** Waiting between two tries takes no time. The limits of single requests never run out. */
const hurried = () => {
  let now = Date.UTC(2027, 0, 1);
  const nanos = () => BigInt(now) * 1_000_000n;
  return Layer.succeed(Clock.Clock, {
    currentTimeMillisUnsafe: () => now,
    currentTimeMillis: Effect.sync(() => now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) =>
      Duration.toMillis(duration) >= 10_000
        ? Effect.never
        : Effect.andThen(
            Effect.sync(() => (now += Math.ceil(Duration.toMillis(duration)))),
            Effect.yieldNow,
          ),
  });
};

const definitionOf = (change: Partial<SiteDefinition>): SiteDefinition => ({
  format: siteFormat,
  name: "Shop",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...change,
});

/** For a site that has one. */
export const oneWorkflow: Partial<SiteDefinition> = {
  handlers: {
    events: [],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [{ name: "follow-up", input: {} }],
  },
};

/** A build whose home page says `page`, with one script that has the page's name in its own. */
export function buildOf(page: string, change: Partial<SiteDefinition> = {}): SiteBuild {
  const definition = definitionOf(change);
  const files = [`/assets/hashed/${page}.js`, "/robots.txt"].map((path) => {
    const bytes = Buffer.from(`${path} of ${page}`);
    return { path, bytes, size: bytes.byteLength, hash: fingerprint([bytes, path]) };
  });
  return {
    definition,
    fingerprint: fingerprint([page, JSON.stringify(definition)]),
    main: "index.js",
    modules: [moduleOf("index.js", Buffer.from(page))],
    compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
    assets: files,
    added: noAddedModules,
  };
}

const Page = Schema.Struct({
  page: Schema.String,
  release: Schema.Int,
  secrets: Schema.Record(Schema.String, Schema.String),
  trusted: Schema.Boolean,
});

export const address = "https://shop.try.workers.dev";

type Command =
  | "destroy"
  | SiteBuild
  | { readonly backUpTo: string }
  | { readonly rewindTo: Date }
  | { readonly restoreFrom: string; readonly build: SiteBuild };

/** The site "shop" in an account, and what its owner can do with it. */
export function openShop(account: FakeAccount = fakeAccount(), name = "shop", pakshi = "1.0.0") {
  const layersWith = (fetch: typeof globalThis.fetch) =>
    Cloudflare.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(Account, { id: accountId }),
          Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(account.token)) }),
          FetchHttpClient.layer.pipe(
            Layer.provideMerge(Layer.succeed(FetchHttpClient.Fetch, fetch)),
          ),
          Layer.succeed(AskHostname, (hostname, path) =>
            Effect.promise(async () => {
              const response = await account.fetch(`https://${hostname}${path}`);
              return { status: response.status, text: await response.text() };
            }),
          ),
          NodeServices.layer,
          hurried(),
        ),
      ),
    );
  const layers = layersWith(account.fetch);
  const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof layers>>) =>
    Effect.runPromise(Effect.provide(effect, layers));

  const runtimeOf = (runtime: string) =>
    runtimeBuildOf(pakshi, runtimeCode(runtime), [
      { name: "studio/v/local/index.html", bytes: Buffer.from(`Studio of ${runtime}`) },
      { name: `studio/assets/${runtime}.js`, bytes: Buffer.from(runtime) },
    ]);
  const deployment = (
    build: SiteBuild,
    runtime = "first",
    visitors: Place | null = "asia",
    services: Deployment["services"] = {},
    visitsWorker: string | null = null,
  ) =>
    planDeployment({ name, visitors, build, runtime: runtimeOf(runtime), services, visitsWorker });
  const deploy = (build: SiteBuild, runtime?: string, visitors?: Place) =>
    deployment(build, runtime, visitors).pipe(Effect.flatMap(deploySite));

  const destroy = findOwned(name).pipe(Effect.flatMap(destroySite));

  const backUpTo = (folder: string, night?: string) =>
    Effect.flatMap(openToBackUp(name), (site) => backUp(site, folder, night));
  const restoreFrom = (folder: string, build: SiteBuild, erasedFiles: readonly string[] = []) =>
    restoreSite(
      { name, visitors: null, build, runtime: runtimeOf("new"), services: {} },
      folder,
      ({ source }) =>
        Effect.sync(() => ({
          source,
          staffRevision: null,
          accessRevision: null,
          accounts: [],
          files: [...erasedFiles],
        })),
    );
  const workOf = (command: Command) => {
    if (command === "destroy") return destroy;
    if ("backUpTo" in command) return backUpTo(command.backUpTo).pipe(Effect.asVoid, Effect.orDie);
    if ("rewindTo" in command)
      return rewindSite(name, { at: command.rewindTo, bookmark: null }).pipe(
        Effect.asVoid,
        Effect.orDie,
      );
    if ("restoreFrom" in command)
      return restoreFrom(command.restoreFrom, command.build).pipe(Effect.asVoid, Effect.orDie);
    return deploy(command, "new").pipe(Effect.asVoid, Effect.orDie);
  };

  /** The database of the site's object, which the Runtime Worker has. */
  const siteDatabase = () => account.databases.get(`${name}-runtime`);

  return {
    account,
    backUp: (folder: string, night?: string) => run(backUpTo(folder, night)),
    restore: (folder: string, build: SiteBuild, erasedFiles?: readonly string[]) =>
      run(restoreFrom(folder, build, erasedFiles)),
    rewind: (at: Date, bookmark: string | null = null) => run(rewindSite(name, { at, bookmark })),
    plan: (build: SiteBuild) => run(deployment(build)),
    /** The name that a version of the Runtime has in the site's object. */
    runtimeVersion: (runtime: string) => runtimeOf(runtime).version,
    /** The version of the Runtime that the site's object gives to visitors. */
    liveRuntime() {
      const version = account.liveVersion(`${name}-runtime`);
      const database = siteDatabase();
      return version && database && liveRuntimeOf(version, database);
    },
    /** The file with the modules of this site, beside the version that visitors get. */
    addedModules() {
      const version = account.liveVersion(`${name}-runtime`);
      const database = siteDatabase();
      return version && database && liveModulesOf(version, database);
    },
    /** Asks the live Runtime with the headers that a command gets for it. */
    askRuntime: async (path: string) => {
      const { url, headers } = await run(
        Effect.flatMap(openLiveRuntime(name), ({ url, headers }) =>
          Effect.map(headers, (current) => ({ url, headers: current })),
        ),
      );
      return account.fetch(url + path, { headers });
    },
    /** What a deployment and its dry run tell the owner to do. */
    warnings: (build: SiteBuild, visitors?: Place | null) =>
      run(Effect.flatMap(deployment(build, "first", visitors), findWarnings)),
    deploy: (build: SiteBuild, runtime?: string, visitors?: Place) =>
      run(deploy(build, runtime, visitors)),
    deployWithVisits: (build: SiteBuild, worker: string) =>
      run(deployment(build, "first", "asia", {}, worker).pipe(Effect.flatMap(deploySite))),
    /** With other Workers that the site can call. */
    deployWith: (services: Deployment["services"], build: SiteBuild) =>
      run(deployment(build, "first", "asia", services).pipe(Effect.flatMap(deploySite))),
    /** Runs a command until the process dies at one request. `false` if it was done before. */
    async dieAt(at: number, applied: boolean, command: Command) {
      const { fetch, died } = account.dyingFetch(at, applied);
      const fiber = Effect.runFork(
        Effect.provide(Effect.orDie(workOf(command)), layersWith(fetch)),
      );
      const result = await Promise.race([
        died.then(() => true),
        Effect.runPromise(Fiber.join(fiber)).then(() => false),
      ]);
      fiber.interruptUnsafe();
      return result;
    },
    renewKey: () => run(renewKey(name)),
    ownerLink: (email: string) => run(linkForOwner(name, email)),
    status: () => run(readStatus(name)),
    rollBack: (release: number | null = null) => run(rollBack(name, release)),
    failures: (most = 20) => run(readFailures(name, most)),
    requestLines: (id: string) => run(readRequest(name, id)),
    setSecret: async (secret: string, value: string, ofSite: readonly string[] = []) => {
      await run(setSecret(name, { name: secret, value: Redacted.make(value) }, ofSite));
    },
    deleteSecret: (secret: string) => run(deleteSecret(name, secret)),
    listSecrets: () => run(listSecrets(name)),
    addDomain: (hostname: string) => run(addDomain(name, hostname, { main: false })),
    removeDomain: (hostname: string) => run(removeDomain(name, hostname)),
    destroy: () => run(destroy),
    /** The home page, or `null` if there is none. */
    async page(at = `https://${name}.try.workers.dev`) {
      const response = await account.visit(at);
      if (!response.ok) return null;
      return Schema.decodeUnknownSync(Page)(await response.json());
    },
    /** The release that Studio and jobs follow. */
    activated: () => siteDatabase()?.live,
    activatedBy: () => siteDatabase()?.activatedBy,
    preparedBy: () => siteDatabase()?.preparedBy,
    settingOfRuntime: (key: string) =>
      account.liveVersion(`${name}-runtime`)?.bindings.find((binding) => binding.name === key)
        ?.text,
  };
}
