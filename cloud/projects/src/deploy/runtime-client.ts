import { candidateHeaderName } from "@repo/cloud-edge/names";
import {
  deployerKeyMinutes,
  type DeployerPurpose,
  signDeployerKey,
} from "@repo/definition/hosting";
import { aboutRuntime, deploymentCalls, orderHeaders, runtimeAsker } from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { deriveSecret, type Project, studioAddress } from "../platform.ts";
import type { RuntimeLabel } from "./labels.ts";
import { runtimeVersionOf } from "./runtime-script.ts";

/** What leads a request to one Runtime of a project, the live one or the candidate, and opens it. */
export const headersOf = (
  key: Redacted.Redacted,
  label: RuntimeLabel,
  { live }: { readonly live: boolean },
) => ({
  ...orderHeaders(key, runtimeVersionOf(label)),
  ...(!live && { [candidateHeaderName]: "1" }),
});

/** A key with which a project's Runtime takes orders for 15 minutes. */
export const signKey = Effect.fnUntraced(function* (project: Project, purpose: DeployerPurpose) {
  const secret = Redacted.value(yield* deriveSecret("PAKSHI_KEY", project));
  const now = yield* Clock.currentTimeMillis;
  return Redacted.make(yield* Effect.promise(() => signDeployerKey(secret, purpose, now)));
});

/** Opens the deployment API of a project's Runtime, the live one or the candidate. */
export const openRuntime = Effect.fnUntraced(function* (project: Project) {
  const key = yield* Effect.cachedWithTTL(
    signKey(project, "everything"),
    `${deployerKeyMinutes} minutes`,
  );
  const url = yield* studioAddress(project);
  return (label: RuntimeLabel, { live }: { readonly live: boolean }) => {
    const asker = runtimeAsker({
      who: live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => headersOf(current, label, { live })),
    });
    return { ...deploymentCalls(asker), about: aboutRuntime(asker) };
  };
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
