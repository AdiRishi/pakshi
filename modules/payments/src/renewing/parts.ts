import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Payment } from "../books/rows.ts";
import { isPaidUp } from "../rules/renewals.ts";
import { changeAccess } from "./access.ts";
import { periodOf } from "./calendar.ts";
import { endNow } from "./over.ts";
import { saveSubscription } from "./saving.ts";
import { closeNextPayment, closeOwedParts } from "./stop.ts";

/*
 * A price in parts is paid when all of its parts are, in any order. Mostly each part pays for the next
 * period. One that staff had written down by mistake is owed again with a bill of its own, which has
 * the subscription and no period. Whichever comes first counts, a bill or a charge.
 */

/** The plan that a payment is a part of, while it runs. `null` if there is none. */
const planInParts = Effect.fnUntraced(function* ({ subscriptionId }: Payment) {
  const one = yield* (yield* Books).subscriptions.one(subscriptionId);
  return one?.state === "active" && one.times !== null ? one : null;
});

/** Somebody has paid a bill for a part. It gives the ID of the plan. */
export const countPart = Effect.fnUntraced(function* (id: string, bill: string) {
  const one = yield* (yield* Books).subscriptions.one(id);
  if (one?.state !== "active") return id;
  const timesPaid = one.timesPaid + 1;
  if (!isPaidUp({ ...one, timesPaid })) {
    yield* saveSubscription(id, { timesPaid });
    return id;
  }
  const paidUp = {
    timesPaid,
    renews: false,
    nextPayment: null,
    failedAt: null,
    failures: 0,
    owedSince: null,
    pausedUntil: null,
  };
  yield* closeNextPayment(one);
  yield* saveSubscription(id, paidUp);
  yield* closeOwedParts(id, bill);
  yield* changeAccess(one, periodOf({ ...one, ...paidUp }));
  return id;
});

/**
 * A part that counted is owed again. If all of them had counted, it is the only one that is missing, and
 * the buyer has a week for it. `null` if the payment is no part.
 */
export const owePart = Effect.fnUntraced(function* (payment: Payment) {
  const one = yield* planInParts(payment);
  if (!one) return null;
  const now = yield* Clock.currentTimeMillis;
  const timesPaid = one.timesPaid - 1;
  if (!isPaidUp(one)) {
    yield* saveSubscription(one.id, { timesPaid });
    return { isLastMissing: false };
  }
  yield* saveSubscription(one.id, { timesPaid, owedSince: now, failedAt: now, failures: 0 });
  yield* changeAccess(one, {
    until: new Date(one.paidUntil),
    closesAt: new Date(now),
    closesAs: "payment_failed",
  });
  return { isLastMissing: true };
});

/** Whoever cancels a part cancels what it is a part of. */
export const cancelWithPart = Effect.fnUntraced(function* (payment: Payment) {
  const one = yield* planInParts(payment);
  if (one) yield* endNow(one, "refunded");
});
