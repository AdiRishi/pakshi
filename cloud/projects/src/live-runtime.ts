import { findDatabase, openKey, orderHeaders } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { lookAt } from "./deploy/look.ts";
import { openRuntime } from "./deploy/runtime-client.ts";
import { runtimeVersionOf } from "./deploy/runtime-script.ts";
import { namesOf, type Project, studioAddress } from "./platform.ts";
import { Refused } from "./refused.ts";

const findLiveRuntime = Effect.fnUntraced(function* (project: Project) {
  const { runtime } = yield* lookAt(project);
  const database = yield* findDatabase((yield* namesOf(project)).database);
  if (!runtime || database === null)
    return yield* new Refused({ reason: "Deploy the site first. It has no Studio before that." });
  return { label: runtime, database };
});

/** A link with which somebody becomes an owner in the project's Studio. */
export const linkForOwner = Effect.fn("linkForOwner")(function* (project: Project, email: string) {
  const { label, database } = yield* findLiveRuntime(project);
  const open = yield* openRuntime(project, database);
  return yield* open(label, { live: true }).linkForOwner(email);
});

/** A link with which somebody signs in on the project's site without a code. */
export const linkForAccount = Effect.fn("linkForAccount")(function* (
  project: Project,
  email: string,
) {
  const { label, database } = yield* findLiveRuntime(project);
  const open = yield* openRuntime(project, database);
  return yield* open(label, { live: true }).linkForAccount(email);
});

/**
 * Where the project's Runtime is, and the headers with which it takes orders, as `openLiveRuntime`
 * in `@repo/deploy` gives them for a site in its owner's account. Whoever has them can do everything
 * that a deployment can, for 15 minutes. A command that takes longer asks again after 10.
 */
export const openLiveRuntime = Effect.fn("openLiveRuntime")(function* (project: Project) {
  const { label, database } = yield* findLiveRuntime(project);
  const key = yield* yield* openKey(database);
  return {
    url: yield* studioAddress(project),
    headers: orderHeaders(key, runtimeVersionOf(label)),
  };
});
