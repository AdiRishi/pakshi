import * as Effect from "effect/Effect";

import { rewindDatabase } from "./backup/rewind.ts";
import { findBookmark } from "./cloudflare/database.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

/** Takes the records of a site back to an earlier time, with what D1 keeps for 30 days. */
export const rewindSite = Effect.fn("rewindSite")(function* (name: string, at: Date) {
  const { runtime, database } = yield* lookAtLiveSite(name);
  const { wayBack } = yield* rewindDatabase(database, {
    at,
    bookmark: yield* findBookmark(database, at),
    openRuntime: Effect.map(openRuntime(runtime, database), (open) => open(runtime.live)),
  });
  return { database, wayBack };
});
