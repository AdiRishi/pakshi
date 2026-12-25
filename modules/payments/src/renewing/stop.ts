import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import type { Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { hasBegun } from "../rules/renewals.ts";
import { changeAccess } from "./access.ts";
import { periodOf, periodWhileCharging } from "./calendar.ts";
import { saveSubscription } from "./saving.ts";

/** Nobody pays for the next period any more. What is on its way already goes back when it arrives. */
export const closeNextPayment = Effect.fnUntraced(function* ({
  nextPayment,
}: Pick<Subscription, "nextPayment">) {
  if (nextPayment === null) return [];
  const { sql, attempts, watched } = yield* Books;
  const waiting = yield* attempts.find(sql`payment_id = ${nextPayment} AND ${watched}`);
  return [
    sql<object>`UPDATE payments SET state = 'closed', closed_because = 'not_needed',
      version = version + 1
      WHERE id = ${nextPayment} AND state IN ('open', 'waiting', 'processing')`,
    ...(yield* Effect.forEach(waiting, ({ id }) => actAt("attempt", id))),
  ];
});

/** Closes the payment for the next period unless its money is on its way and still pays for it. */
export const closeUnpaid = Effect.fnUntraced(function* (one: Subscription) {
  const payment = yield* (yield* Books).payments.one(one.nextPayment);
  const isOnItsWay =
    payment?.state === "processing" && hasBegun(one, yield* Clock.currentTimeMillis);
  return { isOnItsWay, closed: isOnItsWay ? [] : yield* closeNextPayment(one) };
});

/** It lasts until what is paid for ends, and doesn't renew. */
export const stopRenewing = Effect.fnUntraced(function* (one: Subscription) {
  // The first payment of a plan that waits belongs to it, and nobody charges it.
  if (one.state !== "active") return yield* saveSubscription(one, { renews: false });
  const { closed, isOnItsWay } = yield* closeUnpaid(one);
  return together(
    yield* saveSubscription(one, {
      renews: false,
      nextPayment: isOnItsWay ? one.nextPayment : null,
    }),
    closed,
    yield* changeAccess(
      one,
      isOnItsWay
        ? periodWhileCharging(one, yield* Clock.currentTimeMillis)
        : periodOf({ ...one, renews: false }),
    ),
  );
});
