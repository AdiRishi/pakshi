import { readProgress } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import type { Project } from "../platform.ts";
import { uploadRuntime } from "./deploy-release.ts";
import type { Found } from "./look.ts";
import { openDeployment } from "./open-deployment.ts";
import { isUpload } from "./runtime-script.ts";
import type { Step, WantedRestoring } from "./step.ts";

/**
 * Makes everything that a backup needs before it can go into a project: its Runtime, with an empty
 * database. While half of the data is there, that Runtime answers nobody but the restore, so nobody
 * signs in to Studio and nothing works by itself.
 */
export const openForRestore = Effect.fn("openForRestore")(function* (
  project: Project,
  { build, runtime, backup }: WantedRestoring,
  step: Step,
  found: Found,
) {
  const deployment = yield* openDeployment(project, { build, runtime, domain: null }, step, found);
  const { runtimeSettings, open } = deployment;
  // A project that has a Runtime can have data, and a restore never overwrites any.
  if (found.runtime) yield* readProgress(open().askDatabase, backup);
  if (!isUpload(found.runtime, runtimeSettings.label)) yield* uploadRuntime(deployment, found);
  yield* open().status;
});
