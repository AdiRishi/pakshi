import { deployerKeyMinutes, versionHeaderName } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { lookAtLiveSite } from "./site/look.ts";
import { writeKey } from "./site/runtime-client.ts";

/** Where the Runtime of the live site is, and the headers with which it takes orders. */
export const openLiveRuntime = Effect.fn("openLiveRuntime")(function* (name: string) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const key = yield* Effect.cachedWithTTL(writeKey(database), `${deployerKeyMinutes} minutes`);
  const headers = Effect.map(key, (current) => ({
    Authorization: `Bearer ${Redacted.value(current)}`,
    [versionHeaderName]: runtime.live.id,
  }));
  return { url: runtime.url, headers };
});
