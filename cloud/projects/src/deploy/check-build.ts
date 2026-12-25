import { refuseFormat } from "@repo/definition";
import { type BuildManifest, SecretsMissing } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { listSecretNames } from "../account/scripts.ts";
import type { StoredRuntime } from "../builds/runtimes.ts";
import type { Project } from "../platform.ts";
import { Refused } from "../refused.ts";
import type { SiteLabel } from "./labels.ts";
import { scriptsOf } from "./look.ts";

/** Refuses a build that can't run with this Runtime or without a secret, before anything changes. */
export const checkBuild = Effect.fn("checkBuild")(function* (
  project: Project,
  { definition }: BuildManifest,
  { accepts }: StoredRuntime,
  live: SiteLabel | null,
) {
  const reason = refuseFormat(definition.format, accepts);
  if (reason !== null) return yield* new Refused({ reason });
  // It runs with the new Runtime until visitors get the next release.
  if (live && refuseFormat(live.format, accepts) !== null)
    return yield* new Refused({
      reason: `The live release of ${project.name} is too old for the new version of Pakshi's Runtime. Deploy the site with a newer version of \`pakshi\` first.`,
    });
  if (!definition.secrets.length) return;
  const { siteCandidate } = yield* scriptsOf(project);
  const known = new Set(yield* listSecretNames(siteCandidate));
  const names = definition.secrets.filter((name) => !known.has(name));
  if (names.length) return yield* new SecretsMissing({ names });
});
