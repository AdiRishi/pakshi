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

interface Earlier {
  readonly at: Date;
  /**
   * What Cloudflare calls the state of that time. `null` to look for the last one that it noted by
   * then, which can be some minutes older.
   */
  readonly bookmark: string | null;
}

/**
 * Takes the records of a site back to an earlier time, with what Cloudflare keeps of the site's
 * database for 30 days. Gives the command that returns to those from before. It names their state,
 * because the time alone would bring back an older one, without the last bookings.
 */
export const rewindSite = Effect.fn("rewindSite")(function* (
  name: string,
  { at, bookmark: given }: Earlier,
) {
  const { runtime, bucket } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, bucket);
  const database = open();
  const bookmark = given ?? (yield* database.momentAt(at));
  if (bookmark === null) return yield* new NoHistory({ at });
  const { bookmark: wayBack, at: before } = yield* database.momentNow;
  const undo = `npx pakshi rewind ${new Date(before).toISOString()} --bookmark ${wayBack}`;
  yield* rewindDatabase(open, { at, bookmark, wayBack }).pipe(
    Effect.catchTag("NotTakenBack", ({ message }) =>
      Effect.fail(new RewindStopped({ reason: message, undo })),
    ),
  );
  return undo;
});
