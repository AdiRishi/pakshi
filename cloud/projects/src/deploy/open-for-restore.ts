import { askDatabase, readProgress } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { Project } from "../platform.ts";
import { uploadCandidate } from "./deploy-release.ts";
import type { Found } from "./look.ts";
import { openDeployment } from "./open-deployment.ts";
import type { Step, WantedRestoring } from "./step.ts";

/**
 * Makes everything that a backup needs before it can go into a project. The Runtime is only a
 * candidate, so nobody signs in to Studio and nothing works by itself while half of the data is there.
 */
export const openForRestore = Effect.fn("openForRestore")(function* (
  project: Project,
  { build, runtime, backup }: WantedRestoring,
  step: Step,
  found: Found,
) {
  const deployment = yield* openDeployment(project, { build, runtime, domain: null }, step, found);
  const { database, runtimeSettings, open } = deployment;
  yield* readProgress((statements) => askDatabase(database, statements), backup);
  yield* uploadCandidate(deployment, found);
  yield* open(runtimeSettings.label, { live: false }).status;
});
