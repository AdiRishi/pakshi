import { refuseFormat } from "@repo/definition";
import { type BuildManifest, setCommands } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { StoredRuntime } from "../builds/runtimes.ts";
import { Refused } from "../outcome.ts";
import type { Project } from "../platform.ts";
import type { SiteLabel } from "./labels.ts";

/** Refuses a build that can't run with this Runtime or without a secret, before anything changes. */
export const checkBuild = Effect.fn("checkBuild")(function* (
  project: Project,
  { definition }: BuildManifest,
  { accepts }: StoredRuntime,
  live: SiteLabel | null,
  missingSecrets: readonly string[],
) {
  const reason = refuseFormat(definition.format, accepts);
  if (reason !== null) return yield* new Refused({ reason });
  // It runs with the new Runtime until visitors get the next release.
  if (live && live.format < accepts.oldest)
    return yield* new Refused({
      reason: `The live release of ${project.name} is too old for the new version of Pakshi's Runtime. Deploy the site with a newer version of \`pakshi\` first.`,
    });
  if (live && live.format > accepts.newest)
    return yield* new Refused({
      reason: `The live release of ${project.name} is too new for this earlier version of Pakshi's Runtime. Keep the version that the project has.`,
    });
  if (missingSecrets.length) {
    const it = missingSecrets.length === 1 ? "it" : "them";
    return yield* new Refused({
      reason: `The site needs ${missingSecrets.join(", ")}, and Pakshi Cloud has no value for ${it}. ${live ? "Visitors still get what was live before. " : ""}Give ${it} on the project's page under Secrets, or like this, and the deployment goes on by itself:\n${setCommands(missingSecrets)}`,
    });
  }
});
