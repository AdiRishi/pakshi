import { type BuildManifest, createBucket, findBucket } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { uploadScript } from "../account/scripts.ts";
import type { StoredRuntime } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { dataName, type Project } from "../platform.ts";
import type { SiteLabel } from "./labels.ts";
import { type Found, scriptsOf } from "./look.ts";
import type { OpenRuntime } from "./runtime-client.ts";
import { runtimeScript, type RuntimeSettings } from "./runtime-script.ts";
import { siteScript, uploadFiles } from "./site-script.ts";
import type { Step, WantedOnline } from "./step.ts";
import { testCandidate } from "./test-candidate.ts";

export interface Deployment {
  readonly project: Project;
  readonly want: WantedOnline;
  readonly manifest: BuildManifest;
  readonly runtime: StoredRuntime;
  readonly settings: RuntimeSettings;
  readonly open: OpenRuntime;
  readonly step: Step;
}

const claimBucket = Effect.fnUntraced(function* (project: Project, step: Step) {
  const name = yield* dataName(project);
  if ((yield* findBucket(name)) === null) yield* step("Creating the bucket", createBucket(name));
});

/**
 * Makes the database fit the build and returns the number of the new release. A new Runtime does
 * that before it takes over, so that its tables are there. The one before it goes on with them.
 */
const prepareRelease = Effect.fn("prepareRelease")(function* (
  { project, manifest, runtime, settings, open, step }: Deployment,
  found: Found,
) {
  const live = open(settings.label, { live: true });
  if (found.runtime?.settings === settings.label.settings)
    return yield* step("Preparing the database", live.prepare(manifest.definition));
  yield* claimBucket(project, step);
  const scripts = yield* scriptsOf(project);
  const script = yield* runtimeScript(project, runtime, settings);
  yield* step("Uploading Pakshi's Runtime", uploadScript(scripts.runtimeCandidate, script));
  const candidate = open(settings.label, { live: false });
  const release = yield* step("Preparing the database", candidate.prepare(manifest.definition));
  yield* step("Starting Pakshi's Runtime", uploadScript(scripts.runtime, script));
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

/** Uploads a release beside the live one, tests it there, and then gives it to visitors. */
export const deployRelease = Effect.fn("deployRelease")(function* (
  deployment: Deployment,
  found: Found,
) {
  const { project, want, manifest, settings, open, step } = deployment;
  const scripts = yield* scriptsOf(project);
  const before = yield* findBuildBefore(deployment, found);
  const [release, candidateFiles] = yield* Effect.all(
    [
      prepareRelease(deployment, found),
      uploadFiles(project, scripts.siteCandidate, manifest, before),
    ],
    { concurrency: "unbounded" },
  );
  const label: SiteLabel = {
    project: project.id,
    build: want.build,
    runtime: want.runtime,
    release,
    format: manifest.definition.format,
  };
  const { script, rules } = yield* siteScript(project, manifest, label);
  yield* step(
    "Uploading the site",
    uploadScript(scripts.siteCandidate, { ...script, assets: { proof: candidateFiles, rules } }),
  );
  const [files] = yield* step(
    `Testing release ${release} before visitors get it`,
    Effect.all(
      [
        uploadFiles(project, scripts.site, manifest, before),
        testCandidate(open(settings.label, { live: true }), scripts.siteCandidate, label),
      ],
      { concurrency: "unbounded" },
    ),
  );
  yield* step(
    `Switching visitors to release ${release}`,
    uploadScript(scripts.site, { ...script, assets: { proof: files, rules } }),
  );
});
