import type { DeployerPurpose } from "@repo/definition";
import { openKey } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { readRuntimeLabel } from "./deploy/labels.ts";
import { lookAt } from "./deploy/look.ts";
import { headersOf, openRuntime } from "./deploy/runtime-client.ts";
import { Refused } from "./outcome.ts";
import { findDatabases, type Project, studioAddress } from "./platform.ts";

const notDeployed = () =>
  new Refused({ reason: "Deploy the site first. It has no Studio and no data before that." });

/** What a project has once it was deployed. `site` is `null` while it is offline. */
export const openLive = Effect.fn("openLive")(function* (project: Project) {
  const { site, runtime: label } = yield* lookAt(project);
  const { database } = yield* findDatabases(project);
  if (!label || database === null) return yield* notDeployed();
  const open = yield* openRuntime(project, database);
  return { site, database, runtime: open(label, { live: true }) };
});

/** A link with which somebody becomes an owner in the project's Studio. */
export const linkForOwner = Effect.fn("linkForOwner")(function* (project: Project, email: string) {
  return yield* (yield* openLive(project)).runtime.linkForOwner(email);
});

/** A link with which somebody signs in on the project's site without a code. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (
  project: Project,
  email: string,
) {
  return yield* (yield* openLive(project)).runtime.linkForAccount(email);
});

/**
 * Where the project's Runtime is, and the headers with which it takes orders for one purpose, for 15
 * minutes. A command that takes longer asks again after 10. A restore goes to the candidate, because
 * the project has no other Runtime yet.
 */
export const openDoor = Effect.fn("openDoor")(function* (
  project: Project,
  purpose: Exclude<DeployerPurpose, "everything">,
) {
  const { tags, runtime } = yield* lookAt(project);
  const { database } = yield* findDatabases(project);
  const live = purpose !== "restore";
  const label = live ? runtime : tags.runtimeCandidate && readRuntimeLabel(tags.runtimeCandidate);
  if (!label || database === null) return yield* notDeployed();
  const key = yield* yield* openKey(database, purpose);
  return { url: yield* studioAddress(project), headers: headersOf(key, label, { live }) };
});
