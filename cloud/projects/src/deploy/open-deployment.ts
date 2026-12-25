import { createDatabase, findMissingSecrets } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { readRuntime } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { hasDomain } from "../claims.ts";
import { Refused } from "../outcome.ts";
import { findDatabases, namesOf, type Project } from "../platform.ts";
import { lastChange, listSecrets } from "../secrets.ts";
import { checkBuild } from "./check-build.ts";
import { type Found, refuseUsedName } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { runtimeSettingsOf } from "./runtime-script.ts";
import { siteSettingsOf } from "./site-script.ts";
import type { Step, WantedOnline } from "./step.ts";

/**
 * Checks that a project can have a build, and finds or makes what its two scripts are bound to first.
 */
export const openDeployment = Effect.fn("openDeployment")(function* (
  project: Project,
  want: Omit<WantedOnline, "state">,
  step: Step,
  found: Found,
) {
  yield* refuseUsedName(project, found.tags);
  // Links in emails lead there, with which people sign in.
  if (want.domain !== null && !(yield* hasDomain(project, want.domain)))
    return yield* new Refused({
      reason: `${want.domain} isn't connected to this project. Connect it first, or choose another main domain.`,
    });
  const [manifest, runtime, secrets, secretsChange] = yield* Effect.all(
    [
      readBuild(project, want.build),
      readRuntime(want.runtime),
      listSecrets(project),
      lastChange(project),
    ],
    { concurrency: "unbounded" },
  );
  const { required, payments } = findMissingSecrets(manifest.definition, secrets);
  yield* checkBuild(project, manifest, runtime, found.site, required);
  const names = yield* namesOf(project);
  const known = yield* findDatabases(project);
  const database =
    known.database ?? (yield* step("Creating the database", createDatabase(names.database)));
  // A project keeps its search, because an earlier build can come back.
  const searchDatabase =
    known.searchDatabase ??
    (manifest.definition.search
      ? yield* step("Creating the search", createDatabase(names.searchDatabase))
      : null);
  const runtimeSettings = yield* runtimeSettingsOf(project, {
    version: runtime.version,
    database,
    searchDatabase,
    domain: want.domain,
    secretsChange,
  });
  const open = yield* openRuntime(project, database);
  return {
    project,
    want,
    manifest,
    runtime,
    runtimeSettings,
    siteSettings: yield* siteSettingsOf(project, manifest),
    database,
    hasSearch: searchDatabase !== null,
    /** The companies with which nobody can pay yet, each with the names of the missing keys. */
    payments,
    open,
    step,
  };
});
/** All that a deployment works with. */
export type Deployment = Effect.Success<ReturnType<typeof openDeployment>>;
