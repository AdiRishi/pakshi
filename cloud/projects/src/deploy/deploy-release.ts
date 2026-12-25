import { CloudflareError, createBucket, createVectors, findBucket } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type NewScript, type Script, uploadScript } from "../account/scripts.ts";
import { readBuild } from "../builds/store.ts";
import { Refused } from "../outcome.ts";
import { namesOf } from "../platform.ts";
import type { SiteLabel } from "./labels.ts";
import { type Found, scriptsOf } from "./look.ts";
import type { Deployment } from "./open-deployment.ts";
import { readyToUpload } from "./runtime-script.ts";
import { siteScript, uploadFiles } from "./site-script.ts";
import { NoteRelease } from "./step.ts";
import { testCandidate } from "./test-candidate.ts";

/** Makes what a new Runtime is bound to, apart from its databases. */
const claimStorage = Effect.fnUntraced(function* ({ project, hasSearch, step }: Deployment) {
  const { bucket, searchIndex, mark } = yield* namesOf(project);
  if ((yield* findBucket(bucket)) === null)
    yield* step("Creating the bucket", createBucket(bucket));
  if (hasSearch) yield* step("Preparing the search index", createVectors(searchIndex, mark));
});

/**
 * Uploads the wanted Runtime beside the live one, where only a deployment reaches it. Returns what
 * uploads the same one again.
 */
export const uploadCandidate = Effect.fn("uploadCandidate")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, runtime, runtimeSettings, step } = deployment;
  yield* claimStorage(deployment);
  const { runtimeCandidate } = yield* scriptsOf(project);
  const upload = yield* readyToUpload(runtime, runtimeSettings, found.runtime);
  yield* step("Uploading Pakshi's Runtime", upload(runtimeCandidate));
  return upload;
});

/**
 * Makes the database fit the build and returns the number of the new release. A new Runtime does
 * that before it takes over, so that its tables are there. The one before it goes on with them.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, manifest, runtimeSettings, open, step } = deployment;
  const live = open(runtimeSettings.label, { live: true });
  if (found.runtime?.settings === runtimeSettings.label.settings)
    return yield* step("Preparing the database", live.prepare(manifest.definition));
  const upload = yield* uploadCandidate(deployment, found);
  const candidate = open(runtimeSettings.label, { live: false });
  const release = yield* step("Preparing the database", candidate.prepare(manifest.definition));
  yield* step("Starting Pakshi's Runtime", upload((yield* scriptsOf(project)).runtime));
  // The site is tested with it next, so it has to be there.
  yield* live.status;
  return release;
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
  const { project, want, manifest, runtimeSettings, siteSettings, open, step } = deployment;
  const scripts = yield* scriptsOf(project);
  const before = yield* findBuildBefore(deployment, found);
  const [release, candidateFiles] = yield* Effect.all(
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
  );
  const [files] = yield* step(
    `Testing release ${release} before visitors get it`,
    Effect.all(
      [
        uploadFiles(project, scripts.site, manifest, before),
        testCandidate(open(runtimeSettings.label, { live: true }), scripts.siteCandidate, label),
      ],
      { concurrency: "unbounded" },
    ),
  );
  yield* (yield* NoteRelease)(release);
  yield* step(
    `Switching visitors to release ${release}`,
    uploadSite(scripts.site, { ...script, assets: { proof: files, workerFirst: false, rules } }),
  );
});
