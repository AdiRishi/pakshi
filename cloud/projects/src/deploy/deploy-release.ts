import { hasStaffScope } from "@repo/definition";
import {
  checkRestoreLaunch,
  checkScopePin,
  checkScopeReplacement,
  checkScopeSupport,
  knownUnscoped,
  CloudflareError,
  createBucket,
  createSearchInstance,
  findBucket,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import {
  hasObjects,
  type NewScript,
  type Script,
  scriptBusy,
  uploadScript,
} from "../account/scripts.ts";
import { type ProjectRuntime, runtimeOfVersion } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { hasDomain } from "../claims.ts";
import { checkLease } from "../lease.ts";
import { Later, ProjectRefused } from "../outcome.ts";
import { namesOf } from "../platform.ts";
import type { SiteLabel } from "./labels.ts";
import { type Found, lookAt, scriptsOf } from "./look.ts";
import type { Deployment } from "./open-deployment.ts";
import { isUpload, keptBy, readyToUpload, runtimeSettingsOf, uploadOf } from "./runtime-script.ts";
import { siteScript, uploadFiles } from "./site-script.ts";
import { NoteRelease, WantsOther } from "./step.ts";
import { testCandidate } from "./test-candidate.ts";

/** Makes what a new Runtime is bound to. Its database comes with the script itself. */
const claimStorage = Effect.fnUntraced(function* ({ project, hasSearch, step }: Deployment) {
  const { bucket, searchIndex, mark } = yield* namesOf(project);
  if ((yield* findBucket(bucket)) === null)
    yield* step("Creating the bucket", createBucket(bucket));
  if (hasSearch) yield* step("Preparing the search index", createSearchInstance(searchIndex, mark));
});

const preflight = Effect.fnUntraced(function* (
  { project, runtime, runtimeSettings, open, manifest }: Deployment,
  found: Found,
) {
  if (!found.runtime) return null;
  if (
    !isUpload(found.runtime, runtimeSettings.label) &&
    !(yield* hasObjects((yield* scriptsOf(project)).runtime))
  )
    return yield* new ProjectRefused({
      reason: `${project.name} still has a database from an earlier version of Pakshi Cloud. Its records don't come along by themselves, so nothing was changed. To start fresh, delete the project and make another one.`,
    });
  const status = yield* open().liveStatus;
  yield* checkScopeReplacement(runtime, manifest.definition, status, found);
  return status;
});
type LiveStatus = Effect.Success<ReturnType<typeof preflight>>;

export const uploadRuntime = (deployment: Deployment, found: Found) =>
  Effect.flatMap(preflight(deployment, found), (status) =>
    replaceRuntime(deployment, found, status),
  );

/**
 * Uploads the script of the project's Runtime with the wanted version beside the one that visitors
 * get. The site's object goes on with that one, because the row that names it stays. If the live
 * Runtime doesn't say which one it is, every version that the script has stays, and the row still
 * decides: nobody gets a version that hasn't prepared the database. The wanted version answers
 * what a deployment asks next, so a broken Runtime can still be replaced.
 */
const replaceRuntime = Effect.fn("replaceRuntime")(function* (
  deployment: Deployment,
  found: Found,
  status: LiveStatus,
) {
  const { project, runtime, runtimeSettings, open, step } = deployment;
  const script = (yield* scriptsOf(project)).runtime;
  const inCharge = status?.runtimes.live ?? null;
  // It is another one if nobody could make the release live that visitors have.
  const forVisitors = status?.releases.find(
    ({ release }) => release === found.site?.release,
  )?.version;
  const there = found.runtime ? [...keptBy(found.runtime), found.runtime.runtime] : [];
  const needed = inCharge === null ? there : [inCharge, ...(forVisitors ? [forVisitors] : [])];
  // Check recovery as well as the live versions before replacing the script. Reuse those exact files.
  const previous = found.runtime ? new Set([found.runtime.runtime, ...needed]) : new Set<string>();
  const versions = yield* Effect.forEach(previous, (name) =>
    name === runtime.version ? Effect.succeed(runtime) : runtimeOfVersion(project, name),
  );
  const kept = versions.filter(
    ({ version }) => version !== runtime.version && needed.includes(version),
  );
  if (status?.staffScope?.required)
    for (const retained of kept) yield* checkScopeSupport(retained, true);
  yield* claimStorage(deployment);
  const upload = yield* readyToUpload(script, runtime, runtimeSettings, kept, versions[0] ?? null);
  yield* step("Uploading Pakshi's Runtime", uploadScript(script, upload));
  const canRestore =
    versions[0]?.enforcesStaffScope || knownUnscoped(status, found.site, found.runtime);
  yield* open(runtime.version)
    .runs({ id: uploadOf(runtimeSettings.label) })
    .pipe(
      Effect.tapError(() =>
        canRestore ? uploadBefore(deployment, found, script, versions) : Effect.void,
      ),
    );
});

const uploadBefore = Effect.fn("uploadBefore")(function* (
  { project, runtimeSettings, open, step }: Deployment,
  { runtime: before, site }: Found,
  script: Script,
  [newest, ...others]: readonly ProjectRuntime[],
) {
  if (!before) return;
  const { domain } = before.config;
  if (domain !== null && !(yield* hasDomain(project, domain)))
    return yield* new Later({
      isTried: true,
      reason: "The previous domain is no longer connected to this project.",
    });
  const settings = yield* runtimeSettingsOf(project, before);
  if (!isUpload(before, settings.label) || !newest)
    return yield* new Later({
      isTried: true,
      reason: "Pakshi couldn't reconstruct the previous Runtime and its settings.",
    });
  const upload = yield* readyToUpload(script, newest, settings, others, null);
  const replace = Effect.gen(function* () {
    const current = yield* lookAt(project);
    if (current.site?.release !== site?.release)
      return yield* new Later({ reason: "The live release changed during recovery." });
    // A gateway can fail after Cloudflare accepted the upload.
    if (current.runtime?.attempt === settings.label.attempt) return;
    if (current.runtime?.attempt !== runtimeSettings.label.attempt)
      return yield* new Later({ reason: "The Runtime changed during recovery." });
    yield* checkLease(project);
    yield* uploadScript(script, upload, "restore");
  });
  yield* step("Restoring the previous Runtime", replace).pipe(
    Effect.retry({
      while: (error) =>
        error instanceof CloudflareError &&
        (error.status === 502 || error.codes.includes(scriptBusy)),
      times: 2,
      schedule: Schedule.exponential("250 millis"),
    }),
    Effect.andThen(open(before.runtime).runs({ id: uploadOf(before) })),
    Effect.mapError((error) =>
      error instanceof WantsOther || error instanceof Later
        ? error
        : new Later({
            isTried: true,
            reason:
              "The new Runtime failed and Pakshi couldn't confirm that the previous Runtime is running. Retry the deployment.",
          }),
    ),
  );
});

/**
 * Makes the database fit the build and returns the number of the new release. The wanted version of
 * the Runtime does that on the project's own data, while visitors get the version before. The site's
 * object gives it to the new release until that is live, and then to everybody. It can stop anywhere:
 * the script is found again by its label, and the object knows which version is in charge.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* (
  deployment: Deployment,
  found: Found,
  status: LiveStatus,
) {
  const { manifest, runtime, runtimeSettings, open, step } = deployment;
  const next = open(runtime.version);
  if (!isUpload(found.runtime, runtimeSettings.label))
    yield* replaceRuntime(deployment, found, status);
  else if (found.site?.worker !== uploadOf(runtimeSettings.label))
    yield* next.runs({ id: uploadOf(runtimeSettings.label) });
  if (found.runtime && !found.site)
    yield* checkRestoreLaunch(next.askDatabase, deployment.want.restoredBackup);
  const release = yield* step("Preparing the database", next.prepare(manifest.definition));
  yield* checkScopePin(
    yield* next.status,
    release,
    hasStaffScope(manifest.definition) || status?.staffScope?.required,
    runtime.version,
  );
  return release;
});

/** The build that visitors get now, if this one replaces another. */
const findBuildBefore = ({ project, want }: Deployment, { site }: Found) =>
  site && site.build !== want.build
    ? readBuild(project, site.build).pipe(
        // Then its scripts are gone too, and only a page that is still open misses them.
        Effect.catchTag("ProjectRefused", () => Effect.succeed(null)),
      )
    : Effect.succeed(null);

/** Cloudflare starts a script once before it takes it. */
const cantStart = 10021;

/** For an upload of the site's own code. If that can't start, its author has to know why. */
export const orCantStart = Effect.mapError((error: Effect.Error<ReturnType<typeof uploadScript>>) =>
  error instanceof CloudflareError && error.codes.includes(cantStart)
    ? new ProjectRefused({
        isTried: true,
        reason: `Cloudflare can't start the new version of the site. Visitors still get what was live before. It said: ${error.detail}`,
      })
    : error,
);
export const switchSite = (script: Script, content: NewScript) =>
  orCantStart(uploadScript(script, content, "switch")).pipe(
    Effect.mapError((error) => {
      if (!(error instanceof CloudflareError)) return error;
      if (error.codes.includes(scriptBusy))
        return new Later({ reason: "Another upload is in progress." });
      if (error.status === 0 || error.status >= 500)
        return new Later({
          reason:
            "Cloudflare didn't confirm the switch. Pakshi Cloud will check which build visitors get before trying again.",
        });
      return error;
    }),
  );

/** Uploads a release beside the live one, tests it there, and then gives it to visitors. */
export const deployRelease = Effect.fn("deployRelease")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, want, manifest, runtime, siteSettings, open, step } = deployment;
  const scripts = yield* scriptsOf(project);
  const status = yield* preflight(deployment, found);
  const before = yield* findBuildBefore(deployment, found);
  const [release, candidateFiles] = yield* Effect.all(
    [
      prepareRelease(deployment, found, status),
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
    worker: uploadOf(deployment.runtimeSettings.label),
    release,
    format: manifest.definition.format,
    settings: siteSettings.settings,
    previous: found.site ?? null,
  };
  const { script, rules } = yield* siteScript(project, manifest, siteSettings, label);
  yield* step(
    "Uploading the site",
    orCantStart(
      uploadScript(scripts.siteCandidate, {
        ...script,
        assets: { proof: candidateFiles, workerFirst: false, rules },
      }),
    ),
  );
  const [files] = yield* step(
    "Testing the new release before visitors get it",
    Effect.all(
      [
        uploadFiles(project, scripts.site, manifest, before),
        testCandidate(open(runtime.version), scripts.siteCandidate, label),
      ],
      { concurrency: "unbounded" },
    ),
  );
  yield* (yield* NoteRelease)(release);
  yield* step(
    "Switching visitors to the new release",
    Effect.andThen(
      checkLease(project),
      switchSite(scripts.site, { ...script, assets: { proof: files, workerFirst: false, rules } }),
    ),
  );
});
