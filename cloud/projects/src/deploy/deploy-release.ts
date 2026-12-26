import {
  CloudflareError,
  createBucket,
  createVectors,
  findBucket,
  hasOtherModules,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { hasObjects, type NewScript, type Script, uploadScript } from "../account/scripts.ts";
import { findRuntimeOf } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { Refused } from "../outcome.ts";
import { namesOf } from "../platform.ts";
import type { SiteLabel } from "./labels.ts";
import { type Found, scriptsOf } from "./look.ts";
import type { Deployment } from "./open-deployment.ts";
import { isUpload, keptBy, readyToUpload, uploadOf } from "./runtime-script.ts";
import { siteScript, uploadFiles } from "./site-script.ts";
import { NoteRelease } from "./step.ts";
import { testCandidate } from "./test-candidate.ts";

/** Makes what a new Runtime is bound to. Its database comes with the script itself. */
const claimStorage = Effect.fnUntraced(function* ({ project, hasSearch, step }: Deployment) {
  const { bucket, searchIndex, mark } = yield* namesOf(project);
  if ((yield* findBucket(bucket)) === null)
    yield* step("Creating the bucket", createBucket(bucket));
  if (hasSearch) yield* step("Preparing the search index", createVectors(searchIndex, mark));
});

/** How long a Runtime may take to say which of its versions visitors get. */
const patienceWithLive = "20 seconds";

/**
 * Uploads the script of the project's Runtime with the wanted version beside the one that visitors
 * get. The site's object goes on with that one, because the row that names it stays. If the live
 * Runtime doesn't say which one it is, every version that the script has stays, and the row still
 * decides: nobody gets a version that hasn't prepared the database. The wanted version answers
 * what a deployment asks next, so a broken Runtime can still be replaced.
 */
export const uploadRuntime = Effect.fn("uploadRuntime")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, runtime, runtimeSettings, open, step } = deployment;
  const script = (yield* scriptsOf(project)).runtime;
  if (found.runtime && !(yield* hasObjects(script)))
    return yield* new Refused({
      reason: `${project.name} still has a database from an earlier version of Pakshi Cloud. Its records don't come along by themselves, so nothing was changed. To start fresh, delete the project and make another one.`,
    });
  yield* claimStorage(deployment);
  const inCharge = found.runtime
    ? yield* open().status.pipe(
        Effect.map(({ runtimes }) => runtimes.live),
        Effect.timeout(patienceWithLive),
        Effect.orElseSucceed(() => null),
      )
    : null;
  const there = found.runtime ? [...keptBy(found.runtime), found.runtime.runtime] : [];
  const names = (inCharge === null ? there : [inCharge]).filter(
    (version) => version !== runtime.version,
  );
  const kept = (yield* Effect.forEach(names, (name) => findRuntimeOf(project, name))).flatMap(
    (stored) => stored ?? [],
  );
  const upload = yield* readyToUpload(project, runtime, runtimeSettings, kept, found.runtime);
  yield* step("Uploading Pakshi's Runtime", upload(script));
  // Some of Cloudflare's servers go on with the script from before for a few seconds.
  yield* open(runtime.version)
    .runs({ id: uploadOf(runtimeSettings.label) })
    .pipe(
      // The Worker in front of the object and the shell in it are new for everybody at once, and
      // nothing tested them. If the object doesn't answer with them, the script from before comes back.
      Effect.tapError(() => Effect.ignore(uploadBefore(deployment, found, script))),
    );
});

/** Uploads the Runtime's script again as its label says that it was. */
const uploadBefore = Effect.fnUntraced(function* (
  { project, runtimeSettings }: Deployment,
  { runtime: before }: Found,
  script: Script,
) {
  if (!before) return;
  const [newest, ...others] = (yield* Effect.forEach([before.runtime, ...keptBy(before)], (name) =>
    findRuntimeOf(project, name),
  )).flatMap((stored) => stored ?? []);
  if (newest?.version !== before.runtime) return;
  const settings = { bindings: runtimeSettings.bindings, label: before };
  yield* (yield* readyToUpload(project, newest, settings, others, null))(script);
});

/**
 * Makes the database fit the build and returns the number of the new release. The wanted version of
 * the Runtime does that on the project's own data, while visitors get the version before. Then one
 * row in the site's object makes it the version for everybody. It can stop anywhere: the script is
 * found again by its label, and the row says which version is in charge.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { manifest, runtime, runtimeSettings, open, step } = deployment;
  if (!isUpload(found.runtime, runtimeSettings.label)) yield* uploadRuntime(deployment, found);
  const next = open(runtime.version);
  const release = yield* step("Preparing the database", next.prepare(manifest.definition));
  const { runtimes } = yield* next.status;
  if (runtimes.live !== runtime.version)
    yield* step("Starting Pakshi's Runtime", next.switchRuntime(runtime.version));
  // The site is tested with it next, so it has to be there.
  yield* open().status;
  const before = runtimes.live;
  const goBack =
    runtimes.all.includes(before) && hasOtherModules(before, runtime.version)
      ? Effect.ignore(next.switchRuntime(before))
      : Effect.void;
  return { release, goBack };
});

/** The build that visitors get now, if this one replaces another. */
const findBuildBefore = ({ project, want }: Deployment, { site }: Found) =>
  site && site.build !== want.build
    ? readBuild(project, site.build).pipe(
        // Then its scripts are gone too, and only a page that is still open misses them.
        Effect.catchTag("Refused", () => Effect.succeed(null)),
      )
    : Effect.succeed(null);

/** Cloudflare starts a script once before it takes it. */
const cantStart = 10021;

/** For an upload of the site's own code. If that can't start, its author has to know why. */
export const orCantStart = Effect.mapError((error: Effect.Error<ReturnType<typeof uploadScript>>) =>
  error instanceof CloudflareError && error.codes.includes(cantStart)
    ? new Refused({
        isTried: true,
        reason: `Cloudflare can't start the new version of the site. Visitors still get what was live before. It said: ${error.detail}`,
      })
    : error,
);
const uploadSite = (script: Script, content: NewScript) =>
  orCantStart(uploadScript(script, content));

/** Uploads a release beside the live one, tests it there, and then gives it to visitors. */
export const deployRelease = Effect.fn("deployRelease")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, want, manifest, siteSettings, open, step } = deployment;
  const scripts = yield* scriptsOf(project);
  const before = yield* findBuildBefore(deployment, found);
  const [{ release, goBack }, candidateFiles] = yield* Effect.all(
    [
      prepareRelease(deployment, found),
      step(
        "Uploading the files for browsers",
        uploadFiles(project, scripts.siteCandidate, manifest, before),
      ),
    ],
    { concurrency: "unbounded" },
  );
  const label: SiteLabel = {
    project: project.id,
    build: want.build,
    runtime: want.runtime,
    release,
    format: manifest.definition.format,
    settings: siteSettings.settings,
  };
  const { script, rules } = yield* siteScript(project, manifest, siteSettings, label);
  yield* step(
    "Uploading the site",
    uploadSite(scripts.siteCandidate, {
      ...script,
      assets: { proof: candidateFiles, workerFirst: false, rules },
    }),
  ).pipe(Effect.tapError(() => goBack));
  const [files] = yield* step(
    `Testing release ${release} before visitors get it`,
    Effect.all(
      [
        uploadFiles(project, scripts.site, manifest, before),
        testCandidate(open(), scripts.siteCandidate, label),
      ],
      { concurrency: "unbounded" },
    ),
  ).pipe(
    // Visitors still get the site from before, with the modules that it was built with.
    Effect.tapErrorTag("Refused", () => goBack),
  );
  yield* (yield* NoteRelease)(release);
  yield* step(
    `Switching visitors to release ${release}`,
    uploadSite(scripts.site, { ...script, assets: { proof: files, workerFirst: false, rules } }),
  );
});
