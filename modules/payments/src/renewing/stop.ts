import { Access } from "@repo/access";
import * as Effect from "effect/Effect";

import type { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { hasBegun } from "../rules/renewals.ts";
import { periodOf, periodWhileCharging } from "./calendar.ts";
import { reasonFor, saveSubscription } from "./saving.ts";

/** Nobody pays for the next period any more. What is on its way already goes back when it arrives. */
export const closeNextPayment = Effect.fnUntraced(function* (
  { sql, watched }: Books,
  { nextPayment }: Pick<Subscription, "nextPayment">,
) {
  if (nextPayment === null) return [];
  const attempts = yield* sql<{ id: string }>`SELECT id FROM payments_attempts
    WHERE payment_id = ${nextPayment} AND ${watched}`;
  return [
    sql<object>`UPDATE payments SET state = 'closed', closed_because = 'not_needed',
      version = version + 1
      WHERE id = ${nextPayment} AND state IN ('open', 'waiting', 'processing')`,
    ...(yield* Effect.forEach(attempts, ({ id }) => actAt("attempt", id))),
  ];
});

/** Closes the payment for the next period unless its money is on its way and still pays for it. */
export const closeUnpaid = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const payment = one.nextPayment === null ? null : yield* books.payment(one.nextPayment);
  const isOnItsWay = payment?.state === "processing" && hasBegun(one, books.now);
  return {
    isOnItsWay,
    statements: isOnItsWay ? [] : yield* closeNextPayment(books, one),
    nextPayment: isOnItsWay ? one.nextPayment : null,
  };
});

/** It lasts until what is paid for ends, and doesn't renew. */
export const stopRenewing = Effect.fnUntraced(function* (books: Books, one: Subscription) {
  const access = yield* Access;
  const { unchanged, now } = books;
  const stopped = { ...one, renews: false };
  // The first payment of a plan that waits belongs to it, and nobody charges it.
  if (one.state !== "active")
    return [
      unchanged("payments_subscriptions", one),
      ...(yield* saveSubscription(books, one, { renews: false })),
    ];
  const { statements, nextPayment, isOnItsWay } = yield* closeUnpaid(books, one);
  const period = isOnItsWay ? periodWhileCharging(one, now) : periodOf(stopped);
  return [
    unchanged("payments_subscriptions", one),
    ...(yield* saveSubscription(books, one, { renews: false, nextPayment })),
    ...statements,
    ...(one.accountId !== null && one.opens
      ? yield* access.change(reasonFor(one.accountId, one.id), period)
      : []),
  ];
});
