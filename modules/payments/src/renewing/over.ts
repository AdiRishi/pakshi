import { Records, type RecordName } from "@repo/data";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { recordOf, type EndedReason, type Subscription } from "../books/rows.ts";
import { doAt, renewJob } from "../jobs.ts";
import { announce } from "../receipts/announce.ts";
import { endAccess } from "./access.ts";
import { saveSubscription } from "./saving.ts";
import { closeNextPayment } from "./stop.ts";

/** Marks a subscription as over. `finish` does the rest, now or when the clock finds it. */
export const endNow = Effect.fnUntraced(function* (
  one: Subscription,
  because: EndedReason,
  removed: readonly RecordName[] | null = null,
) {
  const { subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  return together(
    subscriptions.change(one, {
      state: "ended",
      endedBecause: because,
      endedAt: now,
      removed,
      changing: null,
      nextAt: now,
    }),
    yield* doAt(renewJob, one.id),
    yield* closeNextPayment(one),
  );
});

/** Ends the access of a subscription that is over, deletes the record it made, and says so. */
export const finish = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, save, subscriptions, note } = yield* Books;
  const records = yield* Records;
  const record = recordOf(one);
  const others = record
    ? yield* subscriptions.find(sql`record_collection = ${record.collection}
        AND record_id = ${record.id} AND state IN ('active', 'waiting')`)
    : [];
  const found = record
    ? yield* records.find(record).pipe(Effect.catchTag("Refusal", () => Effect.succeed(null)))
    : null;
  const goes =
    record && found && !found.isDeleted && one.madeRecord && !others.length
      ? yield* records.goingWith([record]).pipe(Effect.orDie)
      : [];
  // What a refund or the site deleted is in the event too.
  const removed = one.removed ?? (found?.isDeleted && record ? [record] : goes);
  const because = one.endedBecause ?? "not_renewed";
  const about = { subscription: one.id };
  yield* save(
    together(
      subscriptions.change(one, { nextAt: null }),
      yield* releaseOlder(one),
      yield* endAccess(one, because),
      goes.length && record ? yield* records.delete([record]).pipe(Effect.orDie) : [],
      yield* announce("ended", [one.id], about, { removed: removed.map((name) => ({ ...name })) }),
      yield* note(about, { _tag: "over", because }),
    ),
  );
});

/** Plans that would have ended for this one keep their time, and don't renew. */
const releaseOlder = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, subscriptions } = yield* Books;
  const olds = yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'`);
  return yield* Effect.forEach(olds, (old) =>
    saveSubscription(old, { replacedBy: null, renews: false }),
  );
});
