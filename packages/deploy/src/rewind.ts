import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { rewindDatabase } from "./backup/rewind.ts";
import { Account } from "./cloudflare/account.ts";
import { currentBookmark, findState } from "./cloudflare/database.ts";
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
 * Takes the records of a site back to an earlier time, with what D1 keeps for 30 days. Gives the
 * moment that they are from, and the command that returns to those from before.
 */
export const rewindSite = Effect.fn("rewindSite")(function* (name: string, wanted: Date) {
  const { id: account } = yield* Account;
  const { runtime, database } = yield* lookAtLiveSite(name);
  const { bookmark, at } = yield* findState(database, wanted);
  const wayBack = yield* currentBookmark(database);
  const undo = `CLOUDFLARE_ACCOUNT_ID=${account} npx cf d1 time-travel restore ${database} --bookmark ${wayBack} --force`;
  yield* rewindDatabase(database, {
    at,
    bookmark,
    wayBack,
    openRuntime: Effect.map(openRuntime(runtime, database), (open) => open(runtime.live)),
  }).pipe(
    Effect.catchTag("NotTakenBack", ({ message }) =>
      Effect.fail(new RewindStopped({ reason: message, undo })),
    ),
  );
  return { at, undo };
});
