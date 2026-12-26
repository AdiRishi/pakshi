import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { rewindDatabase } from "./backup/rewind.ts";
import { NoHistory } from "./cloudflare/errors.ts";
import { openRuntime } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

class RewindStopped extends Schema.TaggedError<RewindStopped, { readonly brand: unique symbol }>(
  "@repo/deploy/RewindStopped",
)("RewindStopped", { reason: Schema.String, undo: Schema.String }) {
  override get message() {
    return `${this.reason} Visitors can see errors until you bring today's records back:\n${this.undo}`;
  }
}

/**
 * Takes the records of a site back to an earlier time, with what Cloudflare keeps of the site's
 * database for 30 days. Gives the command that returns to those from before.
 */
export const rewindSite = Effect.fn("rewindSite")(function* (name: string, at: Date) {
  const { runtime, bucket } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, bucket);
  const database = open();
  const bookmark = yield* database.momentAt(at);
  if (bookmark === null) return yield* new NoHistory({ at });
  const before = new Date(yield* Clock.currentTimeMillis);
  const undo = `npx pakshi rewind ${before.toISOString()}`;
  yield* rewindDatabase(open, {
    at,
    bookmark,
    wayBack: (yield* database.momentNow).bookmark,
  }).pipe(
    Effect.catchTag("NotTakenBack", ({ message }) =>
      Effect.fail(new RewindStopped({ reason: message, undo })),
    ),
  );
  return undo;
});
