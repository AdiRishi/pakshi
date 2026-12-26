import type { DeployerPurpose } from "@repo/definition/hosting";
import { orderHeaders } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { lookAt } from "./deploy/look.ts";
import { keyFor, openRuntime } from "./deploy/runtime-client.ts";
import { Refused } from "./outcome.ts";
import { type Project, studioAddress } from "./platform.ts";

const notDeployed = () =>
  new Refused({ reason: "Deploy the site first. It has no Studio and no data before that." });

/**
 * What a project has once it was deployed. `site` is `null` while it is offline. `runtime` is the
 * version that visitors get, and `open` gives one by name.
 */
export const openLive = Effect.fn("openLive")(function* (project: Project) {
  const { site, runtime } = yield* lookAt(project);
  if (!runtime) return yield* notDeployed();
  const open = yield* openRuntime(project);
  return { site, runtime: open(), open };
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

/** Gives the site another key for what it signs. Everybody has to sign in again. */
export const renewKey = Effect.fn("renewKey")(function* (project: Project) {
  yield* (yield* openLive(project)).runtime.renewKey({ duringRewind: false });
  return {};
});

export type DoorPurpose = Exclude<DeployerPurpose, "everything">;

/**
 * Where the project's Runtime is, and the headers with which it takes orders for one purpose, for 15
 * minutes. A command that takes longer asks again after 10. With the key for a backup it reads the
 * files, and with the one for a restore it fills the database.
 */
export const openDoor = Effect.fn("openDoor")(function* (project: Project, purpose: DoorPurpose) {
  const { runtime } = yield* lookAt(project);
  if (!runtime) return yield* notDeployed();
  const key = yield* keyFor(project, purpose);
  return { url: yield* studioAddress(project), headers: orderHeaders(key) };
});
