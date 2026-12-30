import { checkScopePin, patienceWithLive } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { Script } from "../account/scripts.ts";
import { runtimeOfVersion } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { checkLease } from "../lease.ts";
import { Later, ProjectRefused } from "../outcome.ts";
import { switchSite } from "./deploy-release.ts";
import type { RuntimeLabel, SiteLabel } from "./labels.ts";
import { lookAt, scriptsOf } from "./look.ts";
import type { Deployment } from "./open-deployment.ts";
import { placeholder } from "./placeholder.ts";
import { siteScript, siteSettingsOf, uploadFiles } from "./site-script.ts";

const previousScript = Effect.fnUntraced(function* (
  { project }: Deployment,
  { previous, release }: SiteLabel,
  target: Script,
) {
  if (!previous) return placeholder({ project: project.id, release });
  const manifest = yield* readBuild(project, previous.build);
  const settings = yield* siteSettingsOf(project, manifest);
  const { script, rules } = yield* siteScript(project, manifest, settings, {
    ...previous,
    project: project.id,
    settings: settings.settings,
    format: manifest.definition.format,
    refused: release,
  });
  const proof = yield* uploadFiles(project, target, manifest, null);
  return { ...script, assets: { proof, workerFirst: false, rules } };
});

const waiting = () => new Later({ reason: "Waiting to confirm activation of the live build." });

const sameRelease = (found: SiteLabel, expected: Pick<SiteLabel, "release" | "build" | "worker">) =>
  found.release === expected.release &&
  found.build === expected.build &&
  found.worker === expected.worker;

const restoreSite = Effect.fn("restoreSite")(function* (
  deployment: Deployment,
  site: SiteLabel,
  runtime: RuntimeLabel,
  live: number | null,
) {
  const { project, step } = deployment;
  const target = (yield* scriptsOf(project)).site;
  const script = yield* previousScript(deployment, site, target);
  const restore = Effect.gen(function* () {
    const status = yield* deployment.open().liveStatus;
    const current = yield* lookAt(project);
    if (!current.site) return yield* waiting();
    if (!sameRelease(current.site, site))
      return yield* new Later({
        reason:
          site.previous && sameRelease(current.site, site.previous)
            ? "Cloudflare still reports the previous release. The switch may take a little longer."
            : "Cloudflare reports a different release. Pakshi left it in place.",
      });
    if (
      status?.live !== live ||
      status.worker !== site.worker ||
      current.runtime?.attempt !== runtime.attempt
    )
      return yield* waiting();
    if (site.previous) yield* checkScopePin(status, site.previous.release);
    yield* checkLease(project);
    yield* switchSite(target, script);
  });
  yield* step("Restoring the site after activation failed", restore);
});

/** Returns true if visitors moved back and the next deployment needs a fresh look. */
export const activateSite = Effect.fn("activateSite")(function* (
  deployment: Deployment,
  site: SiteLabel,
  runtime: RuntimeLabel,
  live: number | null,
  which: "previous" | "wanted",
) {
  const { project, step, open } = deployment;
  const activate = open().activate(site.release);
  const previous = which === "previous";
  const attempt = previous ? activate.pipe(Effect.timeout(patienceWithLive)) : activate;
  const result = yield* step(
    previous ? "Finishing the previous deployment" : "Making the release live",
    Effect.andThen(checkLease(project), Effect.result(attempt)),
  );
  if (result._tag === "Success") return false;
  const error = result.failure;
  if (error._tag !== "DefinitionRefused") {
    // A previous Runtime that cannot finish activation must still be replaceable.
    if (previous) return false;
    if (error._tag !== "NoAnswer" && error._tag !== "TimeoutError") return yield* error;
    const status = yield* deployment.open().liveStatus;
    if (status?.worker !== site.worker || status.live !== site.release) return yield* waiting();
    return false;
  }

  const canRestore = site.previous === null || site.previous?.release === live;
  if (canRestore) yield* restoreSite(deployment, site, runtime, live);
  if (previous) return canRestore;
  const outcome = !canRestore
    ? "Visitors still see this build. Deploy a corrected build or roll back."
    : site.previous
      ? "Visitors are back on the previous release."
      : "The site is offline.";
  return yield* new ProjectRefused({
    isTried: true,
    reason: `The Runtime refused to activate build ${site.build}. ${outcome} ${error.reason} Fix the problem and try again.`,
  });
});

/** If the previous run stopped at activation, finish it before replacing the site. */
export const finishLast = Effect.fn("finishLast")(function* (
  deployment: Deployment,
  site: SiteLabel,
  runtime: RuntimeLabel,
) {
  const status = yield* deployment.open().liveStatus;
  if (!status || status.worker !== site.worker) return false;
  if (status.live !== null && status.live >= site.release) return false;
  const theirs = status.releases.find(({ release }) => release === site.release);
  if (!theirs) return false;
  yield* checkScopePin(status, site.release);
  if (theirs.version && theirs.version !== deployment.runtime.version)
    yield* runtimeOfVersion(deployment.project, theirs.version);
  return yield* activateSite(deployment, site, runtime, status.live, "previous");
});
