import { needsSearchIndex } from "@repo/definition";
import { findMissingSecrets, needsWidget } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { runtimeForBuild } from "../builds/runtimes.ts";
import { readBuild } from "../builds/store.ts";
import { hasDomain } from "../claims.ts";
import { prepareProtectedDomains } from "../domains.ts";
import { ProjectRefused } from "../outcome.ts";
import type { Project } from "../platform.ts";
import { lastChange, listSecrets } from "../secrets.ts";
import { checkBuild } from "./check-build.ts";
import { type Found, refuseUsedName } from "./look.ts";
import { openRuntime } from "./runtime-client.ts";
import { runtimeSettingsOf } from "./runtime-script.ts";
import { siteSettingsOf } from "./site-script.ts";
import type { Step, WantedOnline } from "./step.ts";

/** Checks that a project can have a build, and says what its two scripts are bound to. */
export const openDeployment = Effect.fn("openDeployment")(function* (
  project: Project,
  want: Omit<WantedOnline, "state" | "known">,
  step: Step,
  found: Found,
) {
  yield* refuseUsedName(project, found.tags);
  // Links in emails lead there, with which people sign in.
  if (want.domain !== null && !(yield* hasDomain(project, want.domain)))
    return yield* new ProjectRefused({
      reason: `${want.domain} isn't connected to this project. Connect it first, or choose another main domain.`,
    });
  const [manifest, secrets, secretsChange] = yield* Effect.all(
    [readBuild(project, want.build), listSecrets(project), lastChange(project)],
    { concurrency: "unbounded" },
  );
  const runtime = yield* runtimeForBuild(project, want.runtime, manifest);
  const { required, payments } = findMissingSecrets(manifest.definition, secrets);
  yield* checkBuild(manifest, runtime, found.site, required);
  // A project keeps its search, because an earlier build can come back.
  const hasSearch = needsSearchIndex(manifest.definition) || found.runtime?.search === "yes";
  const turnstile = needsWidget(manifest.definition) || !!found.runtime?.config.turnstile;
  if (turnstile) yield* prepareProtectedDomains(project);
  const runtimeSettings = yield* runtimeSettingsOf(project, {
    runtime: runtime.version,
    ...(hasSearch && { search: "yes" }),
    config: {
      ...(turnstile && { turnstile: project.id }),
      domain: want.domain,
      place: want.visitors,
      secretsChange,
    },
  });
  const open = yield* openRuntime(project);
  return {
    project,
    want,
    manifest,
    runtime,
    runtimeSettings,
    siteSettings: yield* siteSettingsOf(project, manifest),
    hasSearch,
    /** The companies with which nobody can pay yet, each with the names of the missing keys. */
    payments,
    open,
    step,
  };
});
/** All that a deployment works with. */
export type Deployment = Effect.Success<ReturnType<typeof openDeployment>>;
