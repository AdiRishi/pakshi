import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import type { Subscription } from "../books/rows.ts";
import { changeAccess } from "./access.ts";
import { endsUnpaid, periodOf, periodWhileUnsettled } from "./calendar.ts";

/** The provider was due to charge for the next period, and nobody can read what became of that. */
export const isUnread = Effect.fnUntraced(function* (one: Subscription) {
  if (one.scheduleCheck === null || one.failedAt !== null) return false;
  if ((yield* Clock.currentTimeMillis) < one.paidUntil) return false;
  const { sql } = yield* Books;
  const alerts = yield* sql`SELECT 1 FROM payments_attention WHERE about = ${`schedule:${one.id}`}
    AND solved_at IS NULL AND alert ->> '_tag' = 'schedule_unclear'`;
  return alerts.length > 0;
});

/**
 * Whether a plan stays open for longer, because nobody knows if its next period is paid. A buyer who
 * pays has to have begun in time: after the last day, another try opens nothing.
 */
export const isKeptOpen = Effect.fnUntraced(function* (one: Subscription) {
  if (yield* isUnread(one)) return true;
  const { nextPayment: id } = one;
  if (id === null || !(yield* mayBePaid([id])).has(id)) return false;
  const { sql, watched } = yield* Books;
  const inTime = yield* sql`SELECT 1 FROM payments_attempts WHERE payment_id = ${id} AND ${watched}
    AND created_at < ${endsUnpaid(one)} LIMIT 1`;
  return inTime.length > 0;
});

/**
 * Matches the access of a plan to what is known now about its next period. A cancellation, a pause and
 * a dispute have their own rules.
 */
export const matchPlan = Effect.fnUntraced(function* (id: string) {
  const one = yield* (yield* Books).subscriptions.one(id);
  if (one?.state !== "active" || !one.renews || one.replacedBy !== null) return;
  if (one.paused || one.pausedUntil !== null) return;
  yield* changeAccess(one, (yield* isKeptOpen(one)) ? periodWhileUnsettled(one) : periodOf(one));
});

/** The same after an answer about one payment. Money that is on its way has a rule of its own. */
export const matchAccess = Effect.fnUntraced(function* (paymentId: string | null) {
  const { payments, subscriptions } = yield* Books;
  const payment = yield* payments.one(paymentId);
  const one = yield* subscriptions.one(payment?.subscriptionId ?? null);
  if (!one || one.nextPayment !== paymentId) return;
  if (payment?.state === "processing" && !(yield* isKeptOpen(one))) return;
  yield* matchPlan(one.id);
});
