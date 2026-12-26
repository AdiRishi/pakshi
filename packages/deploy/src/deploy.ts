import { randomBytes } from "node:crypto";

import { jobRetries } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { AssetWithBytes } from "./build/files.ts";
import { runtimeVersionOf, studioPageOf } from "./build/runtime-build.ts";
import { ownAssets, uploadAssets } from "./cloudflare/assets.ts";
import { consumeQueue, createQueue } from "./cloudflare/queues.ts";
import { createBucket } from "./cloudflare/storage.ts";
import { createVectors } from "./cloudflare/vectors.ts";
import {
  deployVersion,
  type NewBinding,
  readVersion,
  setSchedule,
  uploadVersion,
} from "./cloudflare/workers.ts";
import { createWorkflow } from "./cloudflare/workflows.ts";
import { everyMinute, isPaired, type Plan } from "./plan.ts";
import { Progress } from "./progress.ts";
import { type OpenRuntime, openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import { SecretsMissing } from "./site/errors.ts";
import { type ClaimedWorker, claimWorkers } from "./site/finding/claim.ts";
import {
  filesOfRuntime,
  filesToKeep,
  readAssetsRecord,
  writeAssetsRecord,
} from "./site/versions/assets-record.ts";
import { addressBinding, hasSiteObject, siteBindings } from "./site/versions/bindings.ts";
import { writeLabel } from "./site/versions/label.ts";
import { checkStillLive, replaceLive, uploadOverLive } from "./site/versions/replace-live.ts";
import { readText, runtimeFingerprint, runtimeVersion } from "./site/versions/runtime-version.ts";
import { switchTo } from "./site/versions/switch.ts";

/**
 * Gives the index of the search. A new Runtime also needs it for a release without a search, because
 * an earlier one is still live, or can come back.
 */
const createSearch = Effect.fnUntraced(function* ({ build, found, uploadRuntime }: Plan) {
  const { names, runtime } = found;
  const had = runtime?.live?.bindings?.some(({ name }) => name === "VECTORS") ?? false;
  if (!build.definition.search && !(uploadRuntime && had)) return null;
  yield* createVectors(names.searchIndex, names.mark);
  return names.searchIndex;
});

const createStorage = (plan: Plan) => {
  const { names, bucket, jobs, deadJobs } = plan.found;
  return Effect.all(
    {
      searchIndex: createSearch(plan),
      bucket: bucket === null ? createBucket(names.bucket) : Effect.void,
      jobs: jobs ? Effect.succeed(jobs) : createQueue(names.jobs),
      deadJobs: deadJobs ? Effect.succeed(deadJobs) : createQueue(names.deadJobs),
    },
    { concurrency: "unbounded" },
  );
};
type Storage = Effect.Success<ReturnType<typeof createStorage>>;

/** Puts data into the database and the bucket, before the Runtime makes them fit the release. */
export type Fill<E, R> = (runtime: RuntimeClient) => Effect.Effect<void, E, R>;

/** What the site and a new Runtime share. A new secret for both, unless they have the same one. */
interface Pair {
  readonly id: string;
  readonly secret: Redacted.Redacted | null;
}

const randomHex = (bytes: number) => randomBytes(bytes).toString("hex");

const pairOf = ({ found }: Plan): Pair =>
  isPaired(found) && found.site?.label
    ? { id: found.site.label.pair, secret: null }
    : { id: randomHex(4), secret: Redacted.make(randomHex(32)) };

/** Uploads the files for browsers, and keeps the scripts that a page from before can still ask for. */
const uploadFiles = Effect.fn("uploadFiles")(function* (
  { name, live, label }: ClaimedWorker,
  files: readonly AssetWithBytes[],
) {
  const earlier = label
    ? filesToKeep(
        readAssetsRecord(yield* readVersion(name, live.id, { withCode: true })).own,
        files,
      )
    : [];
  return yield* uploadAssets(
    ownAssets(name),
    files.map((file) => ({ ...file, read: Effect.succeed(file.bytes) })),
    earlier,
  );
});

/** How long a live Runtime may take to say which of its versions visitors get. */
const patienceWithLive = "20 seconds";

/**
 * Uploads a script for the Runtime Worker that has the new version beside the one that visitors
 * get. The site's object goes on with that one, because the row that names it stays. If the live
 * Runtime doesn't say which one it is, every version that the script has stays, and the row still
 * decides: nobody gets a version that hasn't prepared the database. The new version answers what a
 * deployment asks next, so a broken Runtime can still be replaced.
 */
const uploadRuntime = Effect.fn("uploadRuntime")(function* (
  { runtime: code, found, place }: Plan,
  workers: { readonly site: ClaimedWorker; readonly runtime: ClaimedWorker },
  { searchIndex }: Storage,
  pair: Pair,
  open: OpenRuntime,
) {
  const { site, runtime } = workers;
  const isFirst = !hasSiteObject(runtime.live);
  const liveCode = isFirst
    ? null
    : yield* readVersion(runtime.name, runtime.live.id, { withCode: true });
  const inCharge = liveCode
    ? yield* open().status.pipe(
        Effect.map(({ runtimes }) => runtimes.live),
        Effect.timeout(patienceWithLive),
        Effect.orElseSucceed(() => null),
      )
    : null;
  const others = (liveCode?.modules ?? []).filter((module) => {
    const version = runtimeVersionOf(module);
    return version !== undefined && version !== code.version;
  });
  const kept =
    inCharge === null ? others : others.filter((module) => runtimeVersionOf(module) === inCharge);
  const replaced = new Set(code.studio.map(({ path }) => path));
  const record = liveCode && readAssetsRecord(liveCode);
  const studio = yield* uploadAssets(
    ownAssets(runtime.name),
    code.studio.map((file) => ({ ...file, read: Effect.succeed(file.bytes) })),
    record && kept.length > 0
      ? inCharge === null
        ? [...record.own, ...record.earlier].filter(({ path }) => !replaced.has(path))
        : filesOfRuntime(record, studioPageOf(inCharge), code.studio)
      : [],
  );
  const version = yield* checkStillLive(runtime).pipe(
    Effect.andThen(
      uploadVersion(
        runtime.name,
        runtimeVersion(found.names, code, {
          live: runtime.live,
          kept,
          place,
          searchIndex,
          address: readText(runtime.live, addressBinding) ?? site.url,
          studioAddress: runtime.url,
          secret: pair.secret,
          label: {
            build: runtimeFingerprint(code),
            secrets: runtime.label?.secrets ?? 0,
            pair: pair.id,
          },
          studio,
        }),
        // Cloudflare makes the class of the site's object with the version that goes live.
        { live: isFirst },
      ),
    ),
  );
  if (!isFirst) yield* replaceLive(runtime, version);
  yield* open(code.version)
    .runs(version)
    .pipe(
      // The Worker in front of the object and the shell in it are new for everybody at once, and
      // nothing tested them. If the object doesn't answer with them, the Worker from before comes back.
      Effect.tapError(() =>
        isFirst ? Effect.void : Effect.ignore(deployVersion(runtime.name, runtime.live.id)),
      ),
    );
});

/**
 * Prepares the release with the new version of the Runtime, on the site's own data, while visitors
 * get the version before. A definition that it refuses changes nothing. Then one row in the site's
 * object makes it the version for everybody. It can stop anywhere: what was uploaded is found
 * again, and the row says which version is in charge.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* <E, R>(
  plan: Plan,
  workers: { readonly site: ClaimedWorker; readonly runtime: ClaimedWorker },
  storage: Storage,
  pair: Pair,
  fill: Fill<E, R>,
) {
  const { build, runtime: code, found } = plan;
  const report = yield* Progress;
  const open = yield* openRuntime(workers.runtime, found.names.bucket);
  if (plan.uploadRuntime) {
    yield* report("Uploading Pakshi's Runtime");
    yield* uploadRuntime(plan, workers, storage, pair, open);
  }
  yield* report("Preparing the database");
  const next = open(code.version);
  yield* fill(next);
  const release = yield* next.prepare(build.definition);
  const { runtimes } = yield* next.status;
  if (runtimes.live !== code.version) yield* next.switchRuntime(code.version);
  const client = open();
  yield* client.status;
  return { client, release };
});

/** Cloudflare only connects a queue to a Worker that can read it, so the Runtime is live by now. */
const connectRuntime = Effect.fn("connectRuntime")(function* (
  { found: { names, runtime }, connectQueues, setSchedule: needsSchedule }: Plan,
  { jobs, deadJobs }: Storage,
) {
  const consumes = (queue: string) => runtime?.consumes.includes(queue);
  if (connectQueues) {
    if (!consumes(names.jobs))
      yield* consumeQueue(jobs, names.runtime, { retries: jobRetries, deadQueue: names.deadJobs });
    if (!consumes(names.deadJobs))
      yield* consumeQueue(deadJobs, names.runtime, { retries: jobRetries });
  }
  if (needsSchedule) yield* setSchedule(names.runtime, everyMinute);
});

/** The class that Vite adds to the site's Worker for all of its workflows. */
const workflowClass = "Workflows";
const connectWorkflows = ({ found: { names }, createWorkflow: isMissing }: Plan) =>
  isMissing ? createWorkflow(names.workflows, names.site, workflowClass) : Effect.void;

/**
 * Does what a plan says. It can stop anywhere, and then visitors still get the live release. The
 * same deployment again finds what is there and goes on.
 */
export const deploySite = Effect.fn("deploySite")(function* <E = never, R = never>(
  plan: Plan,
  fill: Fill<E, R> = () => Effect.void,
) {
  const { build, found, unchanged } = plan;
  const { names } = found;
  const { required } = plan.secrets;
  if (required.length) return yield* new SecretsMissing({ names: required });
  const report = yield* Progress;
  if (plan.missing.length) yield* report(`Creating ${plan.missing.join(", ")}`);
  const workers = yield* claimWorkers(found);
  const storage = yield* createStorage(plan);
  const { site, runtime } = workers;
  const address = readText(runtime.live, addressBinding) ?? site.url;

  if (unchanged) {
    yield* connectRuntime(plan, storage);
    yield* connectWorkflows(plan);
    if (unchanged.activate)
      yield* (yield* openRuntime(runtime, names.bucket))().activate(unchanged.release);
    return { release: unchanged.release, address, changed: false, isEverywhere: true };
  }

  const pair = pairOf(plan);
  const [{ client, release }, { proof, kept }] = yield* Effect.all(
    [
      prepareRelease(plan, workers, storage, pair, fill).pipe(
        Effect.tap(() => connectRuntime(plan, storage)),
      ),
      uploadFiles(site, build.assets),
    ],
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
        PAKSHI_SECRET: pair.secret
          ? { type: "secret_text", text: pair.secret }
          : { type: "inherit", version_id: site.live.id },
      }),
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
      pair: pair.id,
    }),
  });
  const isEverywhere = yield* switchTo(site, { version, release }, client, connectWorkflows(plan));
  return { release, address, changed: true, isEverywhere };
});
