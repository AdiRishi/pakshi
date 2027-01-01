import { hasStaffScope, needsSearchIndex } from "@repo/definition";
import { workflowClass } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { checkRestoreLaunch } from "./backup/progress.ts";
import type { AssetWithBytes } from "./build/files.ts";
import { runtimeVersionOf, studioPageOf } from "./build/runtime-build.ts";
import { Account } from "./cloudflare/account.ts";
import { uploadAssets } from "./cloudflare/assets.ts";
import { createSearchInstance } from "./cloudflare/search.ts";
import { createBucket } from "./cloudflare/storage.ts";
import { ensureWidget } from "./cloudflare/turnstile.ts";
import { type NewBinding, readVersion, uploadVersion, type Version } from "./cloudflare/workers.ts";
import { createWorkflow } from "./cloudflare/workflows.ts";
import type { Plan } from "./plan.ts";
import { report } from "./progress.ts";
import { patienceWithLive } from "./site/asking/ask-runtime.ts";
import { openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import {
  RuntimeRecoveryConflict,
  RuntimeRecoveryUnconfirmed,
  SecretsMissing,
} from "./site/errors.ts";
import { type ClaimedWorker, claimWorkers } from "./site/finding/claim.ts";
import { backupWorkflow, siteWorkflow } from "./site/finding/names.ts";
import {
  filesOfRuntime,
  filesToKeep,
  readAssetsRecord,
  writeAssetsRecord,
} from "./site/versions/assets-record.ts";
import {
  addressBinding,
  hasSiteObject,
  serviceBindings,
  siteBindings,
} from "./site/versions/bindings.ts";
import { writeLabel } from "./site/versions/label.ts";
import {
  checkSameRelease,
  checkStillLive,
  replaceLive,
  uploadOverLive,
} from "./site/versions/replace-live.ts";
import { readText, runtimeFingerprint, runtimeVersion } from "./site/versions/runtime-version.ts";
import {
  checkScopePin,
  checkScopeReplacement,
  knownUnscoped,
} from "./site/versions/staff-scope.ts";
import { activateLive, switchTo } from "./site/versions/switch.ts";

/**
 * Gives the index of the search. A new Runtime also needs it for a release without a search, because
 * an earlier one is still live, or can come back.
 */
const createSearch = Effect.fnUntraced(function* ({ build, found, uploadRuntime }: Plan) {
  const { names, runtime } = found;
  const had = runtime?.live?.bindings?.some(({ name }) => name === "AI_SEARCH") ?? false;
  if (!needsSearchIndex(build.definition) && !(uploadRuntime && had)) return null;
  yield* createSearchInstance(names.searchIndex, names.mark);
  return names.searchIndex;
});

const createStorage = (plan: Plan) => {
  const { names, bucket } = plan.found;
  return Effect.all(
    {
      searchIndex: createSearch(plan),
      bucket: bucket === null ? createBucket(names.bucket) : Effect.void,
    },
    { concurrency: "unbounded" },
  );
};
type Storage = Effect.Success<ReturnType<typeof createStorage>>;

/** Puts data into the database and the bucket, before the Runtime makes them fit the release. */
type Fill<E, R> = (runtime: RuntimeClient) => Effect.Effect<void, E, R>;

/** Uploads the files for browsers, and keeps the scripts that a page from before can still ask for. */
const uploadFiles = Effect.fn("uploadFiles")(function* (
  { name, live, label }: ClaimedWorker,
  files: readonly AssetWithBytes[],
) {
  const earlier = label
    ? filesToKeep(
        "site",
        readAssetsRecord(yield* readVersion(name, live.id, { withCode: true })).own,
        files,
      )
    : [];
  return yield* uploadAssets(
    { name },
    files.map((file) => ({ ...file, read: Effect.succeed(file.bytes) })),
    earlier,
  );
});

const restoreRuntime = Effect.fnUntraced(
  function* (site: ClaimedWorker, runtime: ClaimedWorker, candidate: Version) {
    // Another release can already use this Runtime without changing its Worker ID.
    yield* checkSameRelease(site);
    yield* replaceLive({ name: runtime.name, live: candidate }, runtime.live, { once: true });
    // Cloudflare cannot check and switch atomically. Never repeat the write after a conflict.
    yield* Effect.andThen(checkSameRelease(site), checkStillLive(runtime)).pipe(
      Effect.catchTag("SiteChanged", ({ worker }) => new RuntimeRecoveryConflict({ worker })),
    );
  },
  Effect.catchTag("CloudflareError", (error) => new RuntimeRecoveryUnconfirmed(error)),
);

/**
 * Uploads a script for the Runtime Worker that has the new version beside the one that visitors
 * get. The site's object goes on with that one, because the row that names it stays. If the live
 * Runtime doesn't say which one it is, every version that the script has stays, and the row still
 * decides: nobody gets a version that hasn't prepared the database. The new version answers what a
 * deployment asks next, so a broken Runtime can still be replaced.
 */
const uploadRuntime = Effect.fn("uploadRuntime")(function* (
  { runtime: code, found, place, visitsWorker = null, widgetHosts }: Plan,
  workers: { readonly site: ClaimedWorker; readonly runtime: ClaimedWorker },
  { searchIndex }: Storage,
  next: RuntimeClient,
  /** What the live Runtime says, or `null` if it doesn't. */
  status: Effect.Success<ReturnType<typeof finishLast>>,
) {
  const { site, runtime } = workers;
  const isFirst = !hasSiteObject(runtime.live);
  const liveCode = isFirst
    ? null
    : yield* readVersion(runtime.name, runtime.live.id, { withCode: true });
  const inCharge = status?.runtimes.live ?? null;
  // It is another one if nobody could make the release live that visitors have.
  const forVisitors = status?.releases.find(
    ({ release }) => release === site.label?.release,
  )?.version;
  const others = (liveCode?.modules ?? []).filter((module) => {
    const version = runtimeVersionOf(module);
    return version !== undefined && version !== code.version;
  });
  const kept =
    inCharge === null
      ? others
      : others.filter((module) => [inCharge, forVisitors].includes(runtimeVersionOf(module)));
  const keptIncapable =
    kept.length === 0 ||
    runtime.label?.enforcesStaffScope === "no" ||
    status?.staffScope?.capable.length === 0;
  const enforcesStaffScope = code.enforcesStaffScope ? "yes" : keptIncapable ? "no" : null;
  const replaced = new Set(code.studio.map(({ path }) => path));
  const record = liveCode && readAssetsRecord(liveCode);
  const studio = yield* uploadAssets(
    { name: runtime.name },
    code.studio.map((file) => ({ ...file, read: Effect.succeed(file.bytes) })),
    record && kept.length > 0
      ? inCharge === null
        ? [...record.own, ...record.earlier].filter(({ path }) => !replaced.has(path))
        : filesOfRuntime(record, studioPageOf(inCharge), code.studio)
      : [],
  );
  const widget =
    widgetHosts &&
    (yield* ensureWidget({
      name: found.names.mark,
      bucket: found.names.bucket,
      sitekey: readText(runtime.live, "PAKSHI_WIDGET") ?? null,
      domains: [new URL(site.url).hostname, ...widgetHosts],
    }));
  const version = yield* checkStillLive(runtime).pipe(
    Effect.andThen(
      uploadVersion(
        runtime.name,
        runtimeVersion(found.names, code, {
          account: (yield* Account).id,
          live: runtime.live,
          widget,
          kept,
          place,
          searchIndex,
          address: readText(runtime.live, addressBinding) ?? site.url,
          studioAddress: runtime.url,
          visitsWorker,
          label: {
            build: runtimeFingerprint(code, visitsWorker),
            ...(enforcesStaffScope && { enforcesStaffScope }),
            secrets: runtime.label?.secrets ?? 0,
          },
          studio,
        }),
        // Cloudflare makes the class of the site's object with the version that goes live.
        { live: isFirst },
      ),
    ),
  );
  if (!isFirst) yield* replaceLive(runtime, version, { once: true });
  const canRestore =
    !isFirst &&
    (runtime.label?.enforcesStaffScope === "yes" ||
      knownUnscoped(status, site.label, runtime.label));
  yield* next
    .runs(version)
    .pipe(
      Effect.tapError(() => (canRestore ? restoreRuntime(site, runtime, version) : Effect.void)),
    );
  return version;
});

/**
 * Makes the release live that visitors have, if a deployment stopped right before that. From then on it
 * doesn't matter that the next one isn't finished. Answers what the live Runtime says, or `null` if it
 * doesn't. A site whose release can't become live has to be replaced all the same.
 */
const finishLast = Effect.fn("finishLast")(function* (site: ClaimedWorker, client: RuntimeClient) {
  const status = yield* client.liveStatus;
  if (!status) return null;
  const theirs = status.releases.find(({ release }) => release === site.label?.release);
  if (!theirs || theirs.release === status.live) return status;
  yield* checkScopePin(status, theirs.release);
  yield* checkStillLive(site);
  yield* client.activate(theirs.release).pipe(Effect.timeout(patienceWithLive), Effect.ignore);
  return yield* client.liveStatus;
});

/**
 * Prepares the release with the new version of the Runtime, on the site's own data, while visitors
 * get the version before. A definition that it refuses changes nothing. The site's object gives this
 * version to the new release, and to everybody once that is live. It can stop anywhere: what was
 * uploaded is found again, and the object knows which version is in charge.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* <E, R>(
  plan: Plan,
  workers: { readonly site: ClaimedWorker; readonly runtime: ClaimedWorker },
  storage: Storage,
  fill?: Fill<E, R>,
) {
  const { build, runtime: code, found } = plan;
  const client = yield* openRuntime(workers.runtime, found.names.bucket);
  const next = client.atVersion(code.version);
  const status = plan.isNew ? null : yield* finishLast(workers.site, client);
  if (!plan.isNew)
    yield* checkScopeReplacement(code, build.definition, status, {
      site: workers.site.label,
      runtime: workers.runtime.label,
    });
  let { live: runtime } = workers.runtime;
  if (plan.uploadRuntime) {
    yield* report("Uploading Pakshi's Runtime");
    runtime = yield* uploadRuntime(plan, workers, storage, next, status);
  } else if (!workers.site.label) yield* next.runs(runtime);
  if (!found.backups) yield* createWorkflow(backupWorkflow(found.names));
  yield* report("Preparing the database");
  if (fill) yield* fill(next);
  else if (!workers.site.label && !plan.isNew) yield* checkRestoreLaunch(next.askDatabase);
  const release = yield* next.prepare(build.definition);
  yield* checkScopePin(
    yield* next.status,
    release,
    hasStaffScope(build.definition) || status?.staffScope?.required,
    code.version,
  );
  // Whoever makes the release live asks no version, because the object knows which one it has.
  return { client, release, runtime };
});

const connectWorkflows = ({ found: { names }, createWorkflow: isMissing }: Plan) =>
  isMissing ? createWorkflow(siteWorkflow(names)) : Effect.void;

/**
 * Does what a plan says. It can stop anywhere. Visitors then have the release from before or the new
 * one, each with its own Runtime, and the next deployment finishes what is left.
 */
export const deploySite = Effect.fn("deploySite")(function* <
  E = never,
  R = never,
  E2 = never,
  R2 = never,
>(
  plan: Plan,
  restore?: { readonly fill: Fill<E, R>; readonly beforeSwitch: Effect.Effect<void, E2, R2> },
) {
  const { build, found, unchanged } = plan;
  const { names } = found;
  const { required } = plan.secrets;
  if (required.length) return yield* new SecretsMissing({ names: required });
  if (plan.missing.length) yield* report(`Creating ${plan.missing.join(", ")}`);
  const workers = yield* claimWorkers(found);
  const storage = yield* createStorage(plan);
  const { site, runtime } = workers;
  const address = readText(runtime.live, addressBinding) ?? site.url;

  if (unchanged) {
    if (!found.backups) yield* createWorkflow(backupWorkflow(names));
    yield* connectWorkflows(plan);
    if (unchanged.activate)
      yield* activateLive(site, yield* openRuntime(runtime, names.bucket), unchanged.release);
    return {
      release: unchanged.release,
      address,
      studio: runtime.url,
      changed: false,
      isEverywhere: true,
    };
  }

  const [{ client, release, runtime: ours }, { proof, kept }] = yield* Effect.all(
    [prepareRelease(plan, workers, storage, restore?.fill), uploadFiles(site, build.assets)],
    { concurrency: "unbounded" },
  );

  yield* report("Uploading the site");
  const version = yield* uploadOverLive(site, {
    main: build.main,
    modules: [...build.modules, writeAssetsRecord(build.assets, kept)],
    compatibility: build.compatibility,
    bindings: [
      ...siteBindings(build.definition, {
        PAKSHI: {
          type: "service",
          service: names.runtime,
          props: { door: "site", release },
        },
        WORKFLOWS: {
          type: "workflow",
          workflow_name: names.workflows,
          class_name: workflowClass,
        },
        VERSION: { type: "version_metadata" },
      }),
      ...serviceBindings(plan.services),
      ...build.definition.secrets.map((name): NewBinding => ({
        type: "inherit",
        name,
        version_id: site.live.id,
      })),
    ],
    assets: { proof, workerFirst: false },
    tag: writeLabel({
      build: build.fingerprint,
      release,
      format: build.definition.format,
      secrets: site.label?.secrets ?? 0,
    }),
  });
  const isEverywhere = yield* switchTo(
    site,
    { version, release },
    client,
    // Another deployment can have uploaded a Runtime that doesn't have this version any more.
    connectWorkflows(plan).pipe(
      Effect.andThen(checkStillLive({ name: runtime.name, live: ours })),
      Effect.andThen(restore?.beforeSwitch ?? Effect.void),
    ),
  );
  return { release, address, studio: runtime.url, changed: true, isEverywhere };
});
