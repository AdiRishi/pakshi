import { versionHeaderName } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { openKey } from "./site/ask-runtime.ts";
import { lookAtLiveSite } from "./site/look.ts";

/** Where the Runtime of the live site is, and the headers with which it takes orders. */
export const openLiveRuntime = Effect.fn("openLiveRuntime")(function* (name: string) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const key = yield* openKey(database);
  const headers = Effect.map(key, (current) => ({
    Authorization: `Bearer ${Redacted.value(current)}`,
    [versionHeaderName]: runtime.live.id,
  }));
  return { url: runtime.url, headers };
});
