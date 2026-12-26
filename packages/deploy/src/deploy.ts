import { workflowClass } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import type { AssetWithBytes } from "./build/files.ts";
import { hasOtherModules, runtimeVersionOf, studioPageOf } from "./build/runtime-build.ts";
import { ownAssets, uploadAssets } from "./cloudflare/assets.ts";
import { createBucket } from "./cloudflare/storage.ts";
import { createVectors } from "./cloudflare/vectors.ts";
import {
  deployVersion,
  type NewBinding,
  readVersion,
  uploadVersion,
} from "./cloudflare/workers.ts";
import { createWorkflow } from "./cloudflare/workflows.ts";
import type { Plan } from "./plan.ts";
import { report } from "./progress.ts";
import { type OpenRuntime, openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import { SecretsMissing } from "./site/errors.ts";
import { type ClaimedWorker, claimWorkers } from "./site/finding/claim.ts";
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
export type Fill<E, R> = (runtime: RuntimeClient) => Effect.Effect<void, E, R>;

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
          label: {
            build: runtimeFingerprint(code),
            secrets: runtime.label?.secrets ?? 0,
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
  fill: Fill<E, R>,
) {
  const { build, runtime: code, found } = plan;
  const open = yield* openRuntime(workers.runtime, found.names.bucket);
  if (plan.uploadRuntime) {
    yield* report("Uploading Pakshi's Runtime");
    yield* uploadRuntime(plan, workers, storage, open);
  }
  yield* report("Preparing the database");
  const next = open(code.version);
  yield* fill(next);
  const release = yield* next.prepare(build.definition);
  const { runtimes } = yield* next.status;
  if (runtimes.live !== code.version) yield* next.switchRuntime(code.version);
  const client = open();
  yield* client.status;
  const before = runtimes.live;
  const goBack =
    runtimes.all.includes(before) && hasOtherModules(before, code.version)
      ? Effect.ignore(next.switchRuntime(before))
      : Effect.void;
  return { client, release, goBack };
});

const connectWorkflows = ({ found: { names }, createWorkflow: isMissing }: Plan) =>
  isMissing ? createWorkflow(names.workflows, names.site, workflowClass) : Effect.void;

/**
 * Does what a plan says. It can stop anywhere, and then visitors still get the live release. The
 * same deployment again finds what is there and goes on. If the process dies while the new release is
 * tested, the live one runs with the new Runtime until then. Pakshi's own versions work with it, but
 * a module that the site added can have changed. After a failure that this program sees, the modules
 * from before come back.
 */
export const deploySite = Effect.fn("deploySite")(function* <E = never, R = never>(
  plan: Plan,
  fill: Fill<E, R> = () => Effect.void,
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
    yield* connectWorkflows(plan);
    if (unchanged.activate)
      yield* (yield* openRuntime(runtime, names.bucket))().activate(unchanged.release);
    return { release: unchanged.release, address, changed: false, isEverywhere: true };
  }

  const [{ client, release, goBack }, { proof, kept }] = yield* Effect.all(
    [prepareRelease(plan, workers, storage, fill), uploadFiles(site, build.assets)],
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
  }).pipe(Effect.tapError(() => goBack));
  const isEverywhere = yield* switchTo(
    site,
    { version, release },
    client,
    connectWorkflows(plan),
  ).pipe(
    // Visitors still get the site from before, with the modules that it was built with.
    Effect.tapErrorTag(["SiteCrashed", "NoAnswer", "DefinitionRefused"], () => goBack),
  );
  return { release, address, changed: true, isEverywhere };
});
