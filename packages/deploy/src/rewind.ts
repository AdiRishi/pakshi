import { createRewinding, rewindingTable } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readAs } from "./backup/progress.ts";
import { rewindDatabase } from "./backup/rewind.ts";
import { NoHistory } from "./cloudflare/errors.ts";
import { report } from "./progress.ts";
import { type Moment, openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

class RewindStopped extends Schema.TaggedError<RewindStopped, { readonly brand: unique symbol }>(
  "@repo/deploy/RewindStopped",
)("RewindStopped", { reason: Schema.String, undo: Schema.NullOr(Schema.String) }) {
  override get message() {
    const goOn = `${this.reason} The site stays closed until you run the same command again and it gets through.`;
    return this.undo === null
      ? goOn
      : `${goOn} Or bring back the records from before:\n${this.undo}`;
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

const readWayBack = readAs(Schema.Tuple([Schema.String, Schema.Int]));

/** Whether a rewind has closed the site, and the state from before it if the records are earlier. */
const look = Effect.fnUntraced(function* ({ askDatabase }: RuntimeClient) {
  const [closed] = yield* askDatabase([
    { sql: `SELECT 1 FROM sqlite_schema WHERE name = ?`, params: [rewindingTable] },
  ]);
  if (!closed?.length) return { isClosed: false, wayBack: null };
  const [rows] = yield* askDatabase([{ sql: `SELECT way_back, at FROM ${rewindingTable}` }]);
  const [found] = yield* readWayBack(rows);
  const wayBack: Moment | null = found ? { bookmark: found[0], at: found[1] } : null;
  return { isClosed: true, wayBack };
});

/** Closes the site, and gives the state to come back to. Nothing is saved after it. */
const closeSite = Effect.fnUntraced(function* ({ askDatabase, momentNow }: RuntimeClient) {
  yield* askDatabase([{ sql: createRewinding }]);
  const { bookmark, at } = yield* momentNow;
  return { bookmark, at } satisfies Moment;
});

/** Opens the site again after a failure. `false` if it doesn't have today's records. */
const openAgain = Effect.fnUntraced(function* (database: RuntimeClient) {
  const { isClosed, wayBack } = yield* look(database);
  if (wayBack) return false;
  if (isClosed) yield* database.askDatabase([{ sql: `DROP TABLE ${rewindingTable}` }]);
  return true;
});

/**
 * Takes the records of a site back to an earlier time, with what Cloudflare keeps of the site's
 * database for 30 days. Gives the command that returns to those from before. It names their state,
 * because the time alone would bring back an older one, without the last bookings.
 *
 * It can stop anywhere, and then the site stays closed. The next rewind begins with the records from
 * before the one that was stopped, so nothing gets lost in between.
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
  const { wayBack: unfinished } = yield* look(database);

  let undo: string | null = null;
  const work = Effect.gen(function* () {
    const wayBack = unfinished ?? (yield* closeSite(database));
    const command = `npx pakshi rewind ${new Date(wayBack.at).toISOString()} --bookmark ${wayBack.bookmark}`;
    undo = command;
    yield* report(`This leads back to the records of now: ${command}`);
    // Whatever the database has now is half of an earlier rewind.
    if (unfinished) yield* database.goTo(unfinished.bookmark, null);
    yield* rewindDatabase(open, { at, bookmark, wayBack });
    return command;
  });
  const reopen = openAgain(database).pipe(Effect.orElseSucceed(() => false));
  return yield* work.pipe(
    Effect.onInterrupt(() => reopen),
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        if (yield* reopen) return yield* error;
        return yield* new RewindStopped({ reason: error.message, undo });
      }),
    ),
  );
});
