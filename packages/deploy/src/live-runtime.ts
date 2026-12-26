import * as Effect from "effect/Effect";

import { openKey, orderHeaders } from "./site/asking/ask-runtime.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

/** Where the Runtime of the live site is, and the headers with which it takes orders. */
export const openLiveRuntime = Effect.fn("openLiveRuntime")(function* (name: string) {
  const { runtime, bucket } = yield* lookAtLiveSite(name);
  const key = yield* openKey(bucket);
  const headers = Effect.map(key, (current) => orderHeaders(current));
  return { url: runtime.url, headers };
});
