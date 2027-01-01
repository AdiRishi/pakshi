import * as NodeServices from "@effect/platform-node/NodeServices";
import { type SiteDefinition, siteFormat } from "@repo/definition";
import { noAddedModules, type Place } from "@repo/definition/hosting";
import {
  accountId,
  fakeAccount,
  liveModulesOf,
  runtimeCode,
  type FakeAccount,
} from "@repo/testing/cloudflare";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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
  checkLiveRuntime,
  Cloudflare,
  Credentials,
  databaseCalls,
  deleteSecret,
  deploySite,
  destroySite,
  findOwned,
  findWarnings,
  openBackup,
  openToBackUp,
  inviteFirstOwner,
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
import { listSearchInstances } from "../src/shared.ts";
import { AskHostname } from "../src/site/asking/ask-hostname.ts";
import { testResources } from "./resources.ts";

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
export function buildOf(
  page: string,
  change: Partial<SiteDefinition> = {},
  publicFiles: readonly string[] = [],
): SiteBuild {
  const definition = definitionOf(change);
  const files = [`/assets/hashed/${page}.js`, ...publicFiles].map((path) => {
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
  const siteDatabase = () => account.databases.get(`${name}-runtime`);
  const resources = testResources();
  resources.defer(() => {
    const sql = siteDatabase()?.sql;
    if (sql?.isOpen) sql.close();
  });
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

  const destroy = findOwned(name).pipe(
    Effect.flatMap((owned) => {
      resources.use(siteDatabase()?.sql);
      return destroySite(owned);
    }),
  );

  const backUpTo = (folder: string, night?: string) =>
    Effect.flatMap(openToBackUp(name), (site) => backUp(site, folder, night));
  const restoreFrom = Effect.fnUntraced(function* (
    folder: string,
    build: SiteBuild,
    erasedFiles: readonly string[] = [],
  ) {
    const backup = yield* openBackup(folder);
    return yield* restoreSite(
      { name, visitors: null, build, runtime: runtimeOf("new"), services: {} },
      backup,
      ({ source }) =>
        Effect.sync(() => ({
          source,
          staffRevision: null,
          accessRevision: null,
          accounts: [],
          files: [...erasedFiles],
        })),
    );
  });
  const workOf = Effect.fnUntraced(function* (command: Command) {
    if (command === "destroy") return yield* destroy;
    if ("backUpTo" in command) return yield* backUpTo(command.backUpTo);
    if ("rewindTo" in command)
      return yield* rewindSite(name, { at: command.rewindTo, bookmark: null });
    if ("restoreFrom" in command) return yield* restoreFrom(command.restoreFrom, command.build);
    return yield* deploy(command, "new");
  });

  return {
    account,
    backUp: (folder: string, night?: string) => run(backUpTo(folder, night)),
    restore: (folder: string, build: SiteBuild, erasedFiles?: readonly string[]) =>
      run(restoreFrom(folder, build, erasedFiles)),
    rewind: (at: Date, bookmark: string | null = null) => run(rewindSite(name, { at, bookmark })),
    checkRuntime: (build: SiteBuild, runtime: string) =>
      run(checkLiveRuntime(name, runtimeOf(runtime), build.definition)),
    plan: (build: SiteBuild) => run(deployment(build)),
    /** The name that a version of the Runtime has in the site's object. */
    runtimeVersion: (runtime: string) => runtimeOf(runtime).version,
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
    /** Lose the process at a provider request. Finalizers can run locally but cannot reach the site. */
    async stopAt(
      command: Command,
      when: "before" | "after",
      matches: (request: Request) => boolean | Promise<boolean>,
    ) {
      const controller = new AbortController();
      const { signal } = controller;
      const fetch: typeof account.fetch = async (input, init) => {
        if (signal.aborted) return new Response("Disconnected", { status: 500 });
        const request = new Request(input, init);
        if (!(await matches(request))) return account.fetch(request);
        if (when === "after") {
          const response = await account.fetch(request);
          if (!response.ok) throw new Error(`HTTP ${response.status} at ${request.url}`);
        }
        controller.abort();
        throw new TypeError("Connection reset");
      };
      const result = await Effect.runPromiseExit(
        Effect.provide(workOf(command), layersWith(fetch)),
        { signal },
      );
      if (Exit.isSuccess(result)) throw new Error("The command finished without interruption.");
      if (!signal.aborted || !Cause.hasInterruptsOnly(result.cause))
        throw Cause.squash(result.cause);
    },
    signingKeyName: () =>
      run(
        Effect.flatMap(openLiveRuntime(name), (door) =>
          Effect.map(databaseCalls({ ...door, who: name }).momentNow, ({ key }) => key),
        ),
      ),
    renewKey: () => run(renewKey(name)),
    inviteFirstOwner: (email: string, replace: string | null = null) =>
      run(inviteFirstOwner(name, email, replace)),
    status: () => run(readStatus(name)),
    rollBack: (release: number | null = null) => run(rollBack(name, release)),
    failures: (most = 20) => run(readFailures(name, most)),
    requestLines: (id: string) => run(readRequest(name, id)),
    setSecret: async (secret: string, value: string, ofSite: readonly string[] = []) => {
      await run(setSecret(name, { name: secret, value: Redacted.make(value) }, ofSite));
    },
    deleteSecret: (secret: string) => run(deleteSecret(name, secret)),
    listSecrets: () => run(listSecrets(name)),
    listSearchInstances: () => run(listSearchInstances),
    addDomain: (hostname: string) => run(addDomain(name, hostname, { main: false })),
    removeDomain: (hostname: string) => run(removeDomain(name, hostname)),
    destroy: () => run(destroy),
    /** The home page, or `null` if there is none. */
    async page(at = `https://${name}.try.workers.dev`) {
      const response = await account.visit(at);
      if (!response.ok) return null;
      return Schema.decodeUnknownSync(Page)(await response.json());
    },
    activatedBy: () => siteDatabase()?.activatedBy,
  };
}
