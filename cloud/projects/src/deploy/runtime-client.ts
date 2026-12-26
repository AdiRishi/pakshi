import {
  deployerKeyMinutes,
  type DeployerPurpose,
  signDeployerKey,
} from "@repo/definition/hosting";
import {
  aboutRuntime,
  databaseCalls,
  deploymentCalls,
  orderHeaders,
  runtimeAsker,
} from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { deriveSecret, type Project, studioAddress } from "../platform.ts";

/** A key with which a project's Runtime takes orders for 15 minutes. */
export const signKey = Effect.fnUntraced(function* (project: Project, purpose: DeployerPurpose) {
  const secret = Redacted.value(yield* deriveSecret("PAKSHI_KEY", project));
  const now = yield* Clock.currentTimeMillis;
  return Redacted.make(yield* Effect.promise(() => signDeployerKey(secret, purpose, now)));
});

/**
 * Opens the deployment API of a project's Runtime. `version` is one that the site's object has, also
 * if visitors don't get it yet. Without it, the one that visitors get answers.
 */
export const openRuntime = Effect.fnUntraced(function* (project: Project) {
  const key = yield* Effect.cachedWithTTL(
    signKey(project, "everything"),
    `${deployerKeyMinutes} minutes`,
  );
  const url = yield* studioAddress(project);
  return (version?: string) => {
    const door = {
      who: version === undefined ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => orderHeaders(current, version)),
    };
    const asker = runtimeAsker(door);
    return {
      ...deploymentCalls(asker),
      ...databaseCalls(door),
      about: aboutRuntime(asker),
    };
  };
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
