import { hasStaffScope, refuseFormat } from "@repo/definition";
import { type BuildManifest, checkScopeSupport, setCommands } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { ProjectRuntime } from "../builds/runtimes.ts";
import { ProjectRefused } from "../outcome.ts";
import type { SiteLabel } from "./labels.ts";

type Formats = ProjectRuntime["accepts"];

/**
 * Why a live release can't get another Runtime, or `null`. It runs with that one until visitors get
 * the next release.
 */
export function refuseUpgrade(format: number, { oldest, newest }: Formats) {
  if (format < oldest)
    return "Its live release is too old for the new version of Pakshi's Runtime. Deploy the site with a newer version of `pakshi` first.";
  if (format > newest)
    return "Its live release is too new for this earlier version of Pakshi's Runtime. Keep the version that the project has.";
  return null;
}

/** Refuses a build that can't run with this Runtime or without a secret, before anything changes. */
export const checkBuild = Effect.fn("checkBuild")(function* (
  { definition }: BuildManifest,
  runtime: Pick<ProjectRuntime, "accepts" | "enforcesStaffScope">,
  live: SiteLabel | null,
  missingSecrets: readonly string[],
) {
  const { accepts } = runtime;
  yield* checkScopeSupport(runtime, hasStaffScope(definition));
  const reason =
    refuseFormat(definition.format, accepts) ?? (live && refuseUpgrade(live.format, accepts));
  if (reason !== null) return yield* new ProjectRefused({ reason });
  if (missingSecrets.length) {
    const it = missingSecrets.length === 1 ? "it" : "them";
    return yield* new ProjectRefused({
      reason: `The site needs ${missingSecrets.join(", ")}, and Pakshi Cloud has no value for ${it}. ${live ? "Visitors still get what was live before. " : ""}Give ${it} on the project's page under Secrets, or like this, and the deployment goes on by itself:\n${setCommands(missingSecrets)}`,
    });
  }
});
