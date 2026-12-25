import { Access } from "@repo/access";
import { Records, type RecordName } from "@repo/data";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { recordOf, type Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { reasonFor, saveSubscription } from "./saving.ts";
import { closeNextPayment } from "./stop.ts";

/** Marks a subscription as over. `finish` does the rest, now or when the clock finds it. */
export const endNow = Effect.fnUntraced(function* (
  books: Books,
  one: Subscription,
  because: string,
  removed: readonly RecordName[] | null = null,
) {
  const { now, unchanged, update } = books;
  return [
    unchanged("payments_subscriptions", one),
    update("payments_subscriptions", one.id, {
      state: "ended",
      endedBecause: because,
      endedAt: now,
      removed,
      changing: null,
      nextAt: now,
    }),
    yield* actAt("subscription", one.id),
    ...(yield* closeNextPayment(books, one)),
  ];
});

/** Ends the access of a subscription that is over, deletes the record it made, and says so. */
export const finish = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const { batch, unchanged, update, subscriptions, sql, news, note } = books;
  const access = yield* Access;
  const records = yield* Records;
  const record = recordOf(one);
  const others = record
    ? yield* subscriptions(sql`record_collection = ${record.collection}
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
  const id = yield* nameFor("news", one.id, "ended");
  yield* batch([
    unchanged("payments_subscriptions", one),
    update("payments_subscriptions", one.id, { nextAt: null }),
    ...(yield* releaseOlder(books, one)),
    ...(one.accountId !== null && one.opens
      ? yield* access.end(reasonFor(one.accountId, one.id), endingOf(because))
      : []),
    ...(goes.length && record ? yield* records.delete([record]).pipe(Effect.orDie) : []),
    news(id, "ended", { subscription: one.id }, { removed: removed.map((name) => ({ ...name })) }),
    yield* actAt("news", id),
    note({ subscription: one.id }, `It is over (${because}).`),
  ]);
});

const endings = ["refunded", "not_renewed", "payment_failed", "removed"] as const;
const endingOf = (because: string) => endings.find((ending) => ending === because) ?? "removed";

/** Plans that would have ended for this one keep their time, and don't renew. */
const releaseOlder = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const olds = yield* books.subscriptions(books.sql`replaced_by = ${one.id} AND state = 'active'`);
  const statements: Statement<object>[] = [];
  for (const old of olds)
    statements.push(
      books.unchanged("payments_subscriptions", old),
      ...(yield* saveSubscription(books, old, { replacedBy: null, renews: false })),
    );
  return statements;
});
