import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { doAt, settleJob } from "../jobs.ts";
import { hasBegun } from "../rules/renewals.ts";
import { changeAccess } from "./access.ts";
import { periodOf, periodWhileCharging } from "./calendar.ts";
import { saveSubscription } from "./saving.ts";

/** Nobody pays for the next period any more. What is on its way already goes back when it arrives. */
export const closeNextPayment = Effect.fnUntraced(function* ({
  nextPayment,
}: Pick<Subscription, "nextPayment">) {
  if (nextPayment === null) return;
  const { sql, payments, attempts, watched } = yield* Books;
  const payment = yield* payments.one(nextPayment);
  if (payment && payment.state !== "paid" && payment.state !== "closed")
    yield* payments.close(nextPayment, "not_needed");
  const waiting = yield* attempts.find(sql`payment_id = ${nextPayment} AND ${watched}`);
  for (const { id } of waiting) yield* doAt(settleJob, id);
});

/**
 * The bills for parts of its price. Nobody has to pay them once all others are paid, or once it is over.
 * `paidWith` is the payment that has just come, which can be one of them.
 */
export const closeOwedParts = Effect.fnUntraced(function* (
  plan: string,
  paidWith: string | null = null,
) {
  const { sql, payments } = yield* Books;
  const bills = yield* payments.find(sql`subscription_id = ${plan} AND id IS NOT ${paidWith}
    AND state IN ('open', 'processing') AND bill IS NOT NULL`);
  for (const { id, every } of bills)
    if (every === null) yield* closeNextPayment({ nextPayment: id });
});

/**
 * Closes the payment for the next period, unless its money is on its way and `counts`. `true` if that
 * money still counts.
 */
export const closeUnpaid = Effect.fnUntraced(function* (one: Subscription, counts: boolean) {
  const payment = yield* (yield* Books).payments.one(one.nextPayment);
  const isOnItsWay = counts && payment?.state === "processing";
  // The first payment of a plan that waits belongs to it, and nobody has been asked for it.
  if (!isOnItsWay && payment?.state !== "waiting") yield* closeNextPayment(one);
  return isOnItsWay;
});

/** It lasts until what is paid for ends, and doesn't renew. */
export const stopRenewing = Effect.fnUntraced(function* (one: Subscription) {
  const now = yield* Clock.currentTimeMillis;
  const isOnItsWay = yield* closeUnpaid(one, hasBegun(one, now));
  // A plan that waits has what was agreed in its first payment, so it keeps that one.
  if (one.state !== "active") return yield* saveSubscription(one.id, { renews: false });
  yield* saveSubscription(one.id, {
    renews: false,
    nextPayment: isOnItsWay ? one.nextPayment : null,
  });
  yield* changeAccess(
    one,
    isOnItsWay ? periodWhileCharging(one, now) : periodOf({ ...one, renews: false }),
  );
});
