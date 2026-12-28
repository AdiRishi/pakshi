import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { mayBePaid } from "../books/may-be-paid.ts";
import type { Subscription } from "../books/rows.ts";
import { changeAccess } from "./access.ts";
import { endsUnpaid, periodOf, periodWhileUnsettled } from "./calendar.ts";

/**
 * Whether a plan stays open for longer, because nobody knows if its next period is paid. The buyer has
 * to have begun in time: after the last day, another try opens nothing.
 */
export const isKeptOpen = Effect.fnUntraced(function* (one: Subscription) {
  const { nextPayment: id } = one;
  if (id === null || !(yield* mayBePaid([id])).has(id)) return false;
  const { sql, watched } = yield* Books;
  const inTime = yield* sql`SELECT 1 FROM payments_attempts WHERE payment_id = ${id} AND ${watched}
    AND created_at < ${endsUnpaid(one)} LIMIT 1`;
  return inTime.length > 0;
});

/**
 * Matches the access of a plan to what is known now about a payment for its next period. A
 * cancellation, a pause and a dispute have their own rules, and so does money that is on its way.
 */
export const matchAccess = Effect.fnUntraced(function* (paymentId: string | null) {
  const { payments, subscriptions } = yield* Books;
  const payment = yield* payments.one(paymentId);
  const one = yield* subscriptions.one(payment?.subscriptionId ?? null);
  if (one?.state !== "active" || one.nextPayment !== paymentId) return;
  if (!one.renews || one.replacedBy !== null || one.paused || one.pausedUntil !== null) return;
  const isOpen = yield* isKeptOpen(one);
  if (!isOpen && payment?.state === "processing") return;
  yield* changeAccess(one, isOpen ? periodWhileUnsettled(one) : periodOf(one));
});
