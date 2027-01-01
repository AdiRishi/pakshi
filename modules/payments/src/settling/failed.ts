import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { recordFor, type Attempt, type Payment, type Subscription } from "../books/rows.ts";
import type { Reason } from "../provider/index.ts";
import { announce } from "../receipts/announce.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isExpected, wasTried } from "../rules/attempts.ts";
import { endOf } from "../rules/periods.ts";
import { afterReminder } from "../rules/renewals.ts";
import { siteTimeZone } from "../site.ts";
import { tellOrder } from "./order-changed.ts";
import { freePlaces } from "./places.ts";

export interface Failure {
  readonly reason: Reason;
  /** The bank wants the buyer to approve this one. */
  readonly needsBuyer?: true;
  /** The buyer or the bank ended it, so nobody can use the card again. */
  readonly revoked?: true;
}

/** Writes down that an attempt brought nothing, and what that means for what it should pay. */
export const giveUp = Effect.fnUntraced(function* (
  attempt: Attempt,
  payment: Payment | null,
  failure: Failure,
) {
  const { payments, subscriptions, attempts, note } = yield* Books;
  const { reason } = failure;
  yield* attempts.update(attempt.id, {
    state: "failed",
    declined: reason.because === "declined",
    failedAt: yield* Clock.currentTimeMillis,
    lookAt: null,
    silentSince: null,
  });
  yield* subscriptions.clearChanging(attempt.id);
  if (!payment || !isExpected(payment, attempt)) return;
  // It was given up before, so this is the same failure once more.
  if (attempt.state === "late") return;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  const one = yield* subscriptions.one(payment.subscriptionId);
  if (reason.because === "not_needed" && one?.nextPayment === payment.id) {
    yield* payments.close(payment.id, "not_needed");
    yield* saveSubscription(one.id, { nextPayment: null });
    return yield* startSooner(one);
  }
  yield* note(about, { _tag: "not_paid", reason });
  if (!wasTried(attempt)) return;

  if (one && one.nextPayment === payment.id)
    // A bank can try again by itself, and that is still the same charge.
    yield* periodUnpaid(one, payment, failure, attempt.failedAt !== null);
  else yield* saleUnpaid(attempt, payment);
});

/** A bill can be paid again at the same address. What a sale held is free, so that one is over. */
const saleUnpaid = Effect.fnUntraced(function* (attempt: Attempt, payment: Payment) {
  const { payments } = yield* Books;
  const failedAt = yield* Clock.currentTimeMillis;
  if (recordFor(payment) !== null || payment.bill !== null) {
    yield* payments.update(payment.id, { failedAt, state: "open" });
    yield* tellOrder(payment.goods);
  } else {
    yield* payments.close(payment.id, "failed");
    yield* payments.update(payment.id, { failedAt });
    yield* freePlaces(payment);
  }
  yield* announce({ _tag: "payment_failed", to: attempt.payer?.email ?? null }, [attempt.id], {
    payment: payment.id,
  });
});

const periodUnpaid = Effect.fnUntraced(function* (
  one: Subscription,
  payment: Payment,
  { needsBuyer, revoked }: Failure,
  isCounted: boolean,
) {
  const { payments } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const failures = isCounted ? one.failures : one.failures + 1;
  const about = { payment: payment.id, subscription: one.id };
  yield* payments.update(payment.id, { state: "open", ...(!needsBuyer && { failedAt: now }) });
  yield* saveSubscription(one.id, {
    ...(needsBuyer ? { needsBuyer } : { failures, failedAt: one.failedAt ?? now }),
    ...(revoked && { method: null, approvedBy: null }),
    ...((needsBuyer ?? revoked) && { reminders: afterReminder(one, now) }),
  });
  // Nobody has to pay for a plan that stops anyway.
  if (one.renews && one.replacedBy === null)
    yield* announce(
      needsBuyer ? { _tag: "to_pay" } : { _tag: "payment_failed", first: failures === 1 },
      [payment.id, failures],
      about,
    );
  if (one.state === "active") yield* changeAccess(one, periodOf(one));
  yield* startSooner(one);
});

/** A replacement need not wait for a period the old plan never paid for. */
const startSooner = Effect.fnUntraced(function* (old: Subscription) {
  const { payments, subscriptions } = yield* Books;
  const next = yield* subscriptions.one(old.replacedBy);
  if (next?.state !== "waiting" || next.periods !== 0) return;
  const payment = yield* payments.one(next.nextPayment);
  if (!payment?.deal) return;
  const starts = Math.max(yield* Clock.currentTimeMillis, old.paidUntil);
  const calendar = { from: starts, periods: 1 };
  const until = endOf(calendar, next.every, yield* siteTimeZone);
  yield* payments.update(payment.id, { deal: { ...payment.deal, starts, until, calendar } });
  yield* saveSubscription(next.id, {
    startsAt: starts,
    countedFrom: starts,
    paidFrom: starts,
    paidUntil: starts,
  });
});
