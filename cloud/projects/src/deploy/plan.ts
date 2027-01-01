import { needsSearchIndex } from "@repo/definition";
import {
  type BuildManifest,
  widgetPlan,
  needsWidget,
  checkScopeReplacement,
  encodeBuild,
  findMissingSecrets,
  versionWith,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { filesMissing, checkLimits } from "../builds/offer.ts";
import { readRuntime } from "../builds/runtimes.ts";
import { listFiles } from "../builds/store.ts";
import { listOwnDomains } from "../claims.ts";
import { siteAddress, type Project } from "../platform.ts";
import { listSecrets } from "../secrets.ts";
import { checkBuild } from "./check-build.ts";
import { lookAt, refuseUsedName } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";

/**
 * What a deployment of a build would do, in words, without changing or keeping anything. It doesn't
 * know what else was changed since the last one, such as a payment key.
 */
export const planDeployment = Effect.fn("planDeployment")(function* (
  project: Project,
  manifest: BuildManifest,
  version: string,
) {
  yield* checkLimits(manifest);
  const { build } = yield* encodeBuild(manifest);
  const { site, runtime: liveRuntime, tags } = yield* lookAt(project);
  yield* refuseUsedName(project, tags);
  const [runtime, secrets, files] = yield* Effect.all(
    [readRuntime(version), listSecrets(project), listFiles(project)],
    { concurrency: "unbounded" },
  );
  yield* checkBuild(manifest, runtime, site, []);
  const { required, payments } = findMissingSecrets(manifest.definition, secrets);
  const missing = filesMissing(manifest, files).length;
  const isLive = site?.build === build && site.runtime === version;
  const client = liveRuntime ? (yield* openRuntime(project))() : null;
  if (client)
    yield* checkScopeReplacement(runtime, manifest.definition, yield* client.liveStatus, {
      site,
      runtime: liveRuntime,
    });
  const leftBehind =
    client && !isLive
      ? yield* client.leftBehind(manifest.definition)
      : { values: [], remarks: [], keptUntil: 0 };
  return {
    /** The release that visitors get now, or `null`. */
    live: site?.release ?? null,
    steps: isLive
      ? []
      : [
          ...(needsWidget(manifest.definition)
            ? widgetPlan(manifest.definition, [
                yield* siteAddress(project),
                ...(yield* listOwnDomains(project, false)),
              ])
            : []),
          ...(liveRuntime === null ? ["Create the database and the bucket"] : []),
          ...(needsSearchIndex(manifest.definition) && liveRuntime?.search !== "yes"
            ? ["Create the search"]
            : []),
          ...(missing ? [`Upload ${missing === 1 ? "1 file" : `${missing} files`}`] : []),
          ...(liveRuntime?.runtime === versionWith(version, manifest.added?.hash ?? null)
            ? []
            : [`Start Pakshi's Runtime, version ${version}`]),
          "Make the database fit the site's definition",
          "Test the site while no visitor gets it",
          site
            ? `Switch visitors from release ${site.release} to the new one`
            : `Put ${project.name} online`,
        ],
    /** Secrets without which it would be refused. */
    required,
    /** The companies with which nobody could pay yet, each with the names of the missing keys. */
    payments,
    leftBehind,
  };
});
