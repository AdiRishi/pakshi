import { type RecordName, records } from "@repo/data/contract";
import { ask, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordOf, type EndedReason, type Subscription } from "../books/rows.ts";
import { doAt, renewJob, scheduleJob } from "../jobs.ts";
import { announce } from "../receipts/announce.ts";
import { endAccess } from "./access.ts";
import { saveSubscription } from "./saving.ts";
import { closeNextPayment, closeOwedParts } from "./stop.ts";

/** Marks a subscription as over. `finish` does the rest, now or when the clock finds it. */
export const endNow = Effect.fnUntraced(function* (
  one: Subscription,
  because: EndedReason,
  removed: readonly RecordName[] | null = null,
) {
  const { subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  yield* subscriptions.update(one.id, {
    state: "ended",
    endedBecause: because,
    endedAt: now,
    removed,
    changing: null,
    nextAt: now,
  });
  yield* doAt(renewJob, one.id);
  yield* closeNextPayment(one);
  yield* closeOwedParts(one.id);
});

/** Ends the access of a subscription that is over, deletes the record it made, and says so. */
export const finish = Effect.fnUntraced(function* (one: Subscription) {
  const { sql, subscriptions, note } = yield* Books;
  const record = recordOf(one);
  const others = record
    ? yield* subscriptions.find(sql`record_collection = ${record.collection}
        AND record_id = ${record.id} AND state IN ('active', 'waiting')`)
    : [];
  const found = record
    ? yield* ask(records, "find", record).pipe(
        Effect.catchTag("Refusal", () => Effect.succeed(null)),
      )
    : null;
  const goes =
    record && found && !found.isDeleted && one.madeRecord && !others.length
      ? yield* ask(records, "going_with", { records: [record] })
      : [];
  // What a refund or the site deleted is in the event too.
  const removed = one.removed ?? (found?.isDeleted && record ? [record] : goes);
  const because = one.endedBecause ?? "not_renewed";
  const about = { subscription: one.id };
  yield* subscriptions.update(one.id, { nextAt: null });
  if (one.scheduleCheck !== null) yield* doAt(scheduleJob, one.id);
  // Plans that would have ended for this one keep their time, and don't renew.
  for (const old of yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'`))
    yield* saveSubscription(old.id, { replacedBy: null, renews: false });
  yield* endAccess(one, because);
  if (goes.length && record) yield* ask(records, "remove", { records: [record] });
  yield* announce("ended", [one.id], about, { removed: removed.map((name) => ({ ...name })) });
  yield* note(about, { _tag: "over", because });
}, transaction);
