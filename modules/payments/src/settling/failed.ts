import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together } from "../books/change.ts";
import { recordFor, type Attempt, type Payment, type Subscription } from "../books/rows.ts";
import type { Reason } from "../provider/index.ts";
import { announce } from "../receipts/announce.ts";
import { changeAccess } from "../renewing/access.ts";
import { periodOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { wasTried } from "../rules/attempts.ts";
import { endOf } from "../rules/periods.ts";
import { afterReminder } from "../rules/renewals.ts";
import { siteTimeZone } from "../site.ts";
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
  const { sql, payments, subscriptions, attempts, note } = yield* Books;
  const { reason } = failure;
  const failed = together(
    attempts.change(attempt, {
      state: "failed",
      failedAt: yield* Clock.currentTimeMillis,
      lookAt: null,
    }),
    sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
      WHERE changing = ${attempt.id}`,
  );
  if (!payment || payment.state === "paid" || payment.state === "closed") return failed;
  // It was given up before, so this is the same failure once more.
  if (attempt.state === "late") return failed;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  const noted = yield* note(about, { _tag: "not_paid", reason });
  if (!wasTried(attempt)) return together(failed, noted);

  const one = yield* subscriptions.one(payment.subscriptionId);
  return together(
    failed,
    noted,
    payments.unchanged(payment),
    one && one.nextPayment === payment.id
      ? // A bank can try again by itself, and that is still the same charge.
        yield* periodUnpaid(one, payment, failure, attempt.failedAt !== null)
      : yield* saleUnpaid(attempt, payment),
  );
});

/** A bill can be paid again at the same address. What a sale held is free, so that one is over. */
const saleUnpaid = Effect.fnUntraced(function* (attempt: Attempt, payment: Payment) {
  const { payments } = yield* Books;
  const failedAt = yield* Clock.currentTimeMillis;
  const isBill = recordFor(payment) !== null;
  return together(
    payments.update(
      payment.id,
      isBill
        ? { failedAt, state: "open" }
        : { failedAt, state: "closed", closedBecause: "failed", heldUntil: null },
    ),
    !isBill && (yield* freePlaces(payment)),
    yield* announce("payment_failed", [attempt.id], { payment: payment.id }),
  );
});

const periodUnpaid = Effect.fnUntraced(function* (
  one: Subscription,
  payment: Payment,
  { needsBuyer, revoked }: Failure,
  isCounted: boolean,
) {
  const { payments, subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const failures = isCounted ? one.failures : one.failures + 1;
  const about = { payment: payment.id, subscription: one.id };
  // A plan that waits for the time that this charge would have paid can start at once.
  const next = yield* subscriptions.one(one.replacedBy);
  return together(
    payments.update(payment.id, { state: "open", ...(!needsBuyer && { failedAt: now }) }),
    yield* saveSubscription(one, {
      ...(needsBuyer ? { needsBuyer } : { failures, failedAt: one.failedAt ?? now }),
      ...(revoked && { method: null }),
      ...((needsBuyer ?? revoked) && { reminders: afterReminder(one, now) }),
    }),
    // Nobody has to pay for a plan that stops anyway.
    one.renews &&
      one.replacedBy === null &&
      (yield* announce(needsBuyer ? "to_pay" : "payment_failed", [payment.id, failures], about, {
        first: failures === 1,
      })),
    one.state === "active" && (yield* changeAccess(one, periodOf(one))),
    next?.state === "waiting" && next.periods === 0 && (yield* startSooner(next, one)),
  );
});

const startSooner = Effect.fnUntraced(function* (next: Subscription, old: Subscription) {
  const { payments } = yield* Books;
  const payment = yield* payments.one(next.nextPayment);
  if (!payment?.deal) return null;
  const starts = Math.max(yield* Clock.currentTimeMillis, old.paidUntil);
  const calendar = { from: starts, periods: 1 };
  const until = endOf(calendar, next.every, yield* siteTimeZone);
  return together(
    payments.update(payment.id, { deal: { ...payment.deal, starts, until, calendar } }),
    yield* saveSubscription(next, {
      startsAt: starts,
      countedFrom: starts,
      paidFrom: starts,
      paidUntil: starts,
    }),
  );
});
