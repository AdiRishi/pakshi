import { randomBytes } from "node:crypto";

import { jobRetries } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { AssetWithBytes } from "./build/files.ts";
import { ownAssets, uploadAssets } from "./cloudflare/assets.ts";
import { consumeQueue, createQueue } from "./cloudflare/queues.ts";
import { createBucket, createDatabase } from "./cloudflare/storage.ts";
import { createVectors } from "./cloudflare/vectors.ts";
import { type NewBinding, readVersion, setSchedule } from "./cloudflare/workers.ts";
import { createWorkflow } from "./cloudflare/workflows.ts";
import { everyMinute, isPaired, type Plan } from "./plan.ts";
import { Progress } from "./progress.ts";
import { openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import { SecretsMissing } from "./site/errors.ts";
import { type ClaimedWorker, claimWorkers } from "./site/finding/claim.ts";
import { filesToKeep, readAssetsRecord, writeAssetsRecord } from "./site/versions/assets-record.ts";
import { addressBinding, siteBindings } from "./site/versions/bindings.ts";
import { writeLabel } from "./site/versions/label.ts";
import {
  checkStillLive,
  replaceLive,
  testBesideLive,
  uploadOverLive,
} from "./site/versions/replace-live.ts";
import { readText, runtimeFingerprint, runtimeVersion } from "./site/versions/runtime-version.ts";
import { switchTo } from "./site/versions/switch.ts";

/**
 * Gives the database of the search. A new Runtime also needs it for a release without a search,
 * because an earlier one is still live, or can come back.
 */
const createSearch = Effect.fnUntraced(function* ({ build, found, uploadRuntime }: Plan) {
  const { names, searchDatabase } = found;
  if (!build.definition.search && !(uploadRuntime && searchDatabase !== null)) return null;
  const database = searchDatabase ?? (yield* createDatabase(names.searchDatabase));
  yield* createVectors(names.searchIndex, names.mark);
  return database;
});

const createStorage = (plan: Plan) => {
  const { names, database, bucket, jobs, deadJobs } = plan.found;
  return Effect.all(
    {
      database: database === null ? createDatabase(names.database) : Effect.succeed(database),
      search: createSearch(plan),
      bucket: bucket === null ? createBucket(names.bucket) : Effect.void,
      jobs: jobs ? Effect.succeed(jobs) : createQueue(names.jobs),
      deadJobs: deadJobs ? Effect.succeed(deadJobs) : createQueue(names.deadJobs),
    },
    { concurrency: "unbounded" },
  );
};
type Storage = Effect.Success<ReturnType<typeof createStorage>>;

/** Puts data into the database and the bucket, before the Runtime makes them fit the release. */
export type Fill<E, R> = (to: {
  readonly database: string;
  readonly client: RuntimeClient;
}) => Effect.Effect<void, E, R>;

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

/**
 * Prepares the release. A new Runtime does that before it gets any work, so that a definition that
 * it refuses changes nothing, and so that its tables are there when it takes over.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* <E, R>(
  plan: Plan,
  workers: { readonly site: ClaimedWorker; readonly runtime: ClaimedWorker },
  { database, search }: Storage,
  pair: Pair,
  fill: Fill<E, R>,
) {
  const { build, runtime: code, found, uploadRuntime } = plan;
  const { site, runtime } = workers;
  const report = yield* Progress;
  const open = yield* openRuntime(runtime, database);
  if (!uploadRuntime) {
    yield* report("Preparing the database");
    yield* checkStillLive(runtime);
    const client = open(runtime.live);
    yield* fill({ database, client });
    return { client, release: yield* client.prepare(build.definition) };
  }
  yield* report("Uploading Pakshi's Runtime");
  const studio = yield* uploadFiles(runtime, code.studio);
  const version = yield* uploadOverLive(
    runtime,
    runtimeVersion(found.names, code, {
      live: runtime.live,
      database,
      search,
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
  );
  yield* report("Preparing the database");
  const release = yield* testBesideLive(
    runtime,
    version,
    Effect.gen(function* () {
      const client = open(version, { live: false });
      yield* fill({ database, client });
      return yield* client.prepare(build.definition);
    }),
  );
  yield* replaceLive(runtime, version);
  const client = open(version);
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
      yield* (yield* openRuntime(runtime, storage.database))(runtime.live).activate(
        unchanged.release,
      );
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
