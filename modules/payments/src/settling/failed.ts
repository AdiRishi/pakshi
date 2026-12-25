import { Access } from "@repo/access";
import { Records } from "@repo/data";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { recordFor, type Attempt, type Payment, type Subscription } from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import { periodOf } from "../renewing/calendar.ts";
import { reasonFor, saveSubscription } from "../renewing/saving.ts";
import { endOf } from "../rules/periods.ts";

export interface Failure {
  readonly reason: string;
  /** The bank wants the buyer to approve this one. */
  readonly needsBuyer?: true;
  /** The buyer or the bank ended it, so nobody can use the card again. */
  readonly revoked?: true;
}

/** Writes down that an attempt brought nothing, and what that means for what it should pay. */
export const giveUp = Effect.fnUntraced(function* (
  books: Books,
  attempt: Attempt,
  payment: Payment | null,
  failure: Failure,
) {
  const { sql, update, attemptUnchanged, note } = books;
  const statements: Statement<object>[] = [
    attemptUnchanged(attempt),
    update("payments_attempts", attempt.id, {
      state: "failed",
      reason: failure.reason,
      lookAt: null,
    }),
    sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
      WHERE changing = ${attempt.id}`,
  ];
  if (!payment || payment.state === "paid" || payment.state === "closed") return statements;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  // Leaving a page is no failure. The page can be opened again.
  const wasTried = attempt.kind === "charge" || attempt.state === "processing";
  if (!wasTried) return [...statements, note(about, `Nobody paid. ${failure.reason}`)];

  statements.push(note(about, failure.reason), books.unchanged("payments", payment));
  const one =
    payment.subscriptionId === null ? null : yield* books.subscription(payment.subscriptionId);
  if (one && one.nextPayment === payment.id)
    return [...statements, ...(yield* periodUnpaid(books, one, payment, failure))];
  return [...statements, ...(yield* saleUnpaid(books, attempt, payment))];
});

/** A bill can be paid again at the same address. What a sale held is free, so that one is over. */
const saleUnpaid = Effect.fnUntraced(function* (books: Books, attempt: Attempt, payment: Payment) {
  const { update, now } = books;
  const news = yield* nameFor("news", attempt.id, "failed");
  const stays = recordFor(payment) !== null;
  const records = yield* Records;
  return [
    update("payments", payment.id, {
      failedAt: now,
      ...(stays
        ? { state: "open" as const }
        : { state: "closed" as const, closedBecause: "failed", heldUntil: null }),
    }),
    ...(stays
      ? []
      : yield* records
          .release(payment.creates)
          .pipe(Effect.catchTag("Refusal", () => Effect.succeed([])))),
    books.news(news, "payment_failed", { payment: payment.id }, {}),
    yield* actAt("news", news),
  ];
});

const periodUnpaid = Effect.fnUntraced(function* (
  books: Books,
  one: Subscription,
  payment: Payment,
  { needsBuyer, revoked }: Failure,
) {
  const { now, update } = books;
  const failures = one.failures + 1;
  const news = yield* nameFor("news", payment.id, "failure", failures);
  const access = yield* Access;
  const statements = [
    books.unchanged("payments_subscriptions", one),
    update("payments", payment.id, { state: "open", ...(!needsBuyer && { failedAt: now }) }),
    ...(yield* saveSubscription(books, one, {
      ...(needsBuyer
        ? { needsBuyer: true, reminders: now >= one.paidUntil ? 2 : 1 }
        : { failures, failedAt: one.failedAt ?? now }),
      ...(revoked && { method: null, reminders: now >= one.paidUntil ? 2 : 1 }),
    })),
    // Nobody has to pay for a plan that stops anyway.
    ...(one.renews && one.replacedBy === null
      ? [
          books.news(
            news,
            needsBuyer ? "to_pay" : "payment_failed",
            { payment: payment.id, subscription: one.id },
            { first: failures === 1 },
          ),
          yield* actAt("news", news),
        ]
      : []),
  ];
  if (one.accountId !== null && one.opens && one.state === "active")
    statements.push(...(yield* access.change(reasonFor(one.accountId, one.id), periodOf(one))));
  // A plan that waits for the time that this charge would have paid can start at once.
  if (one.replacedBy === null) return statements;
  const next = yield* books.subscription(one.replacedBy);
  if (next?.state === "waiting" && next.periods === 0)
    statements.push(...(yield* startSooner(books, next, one)));
  return statements;
});

const startSooner = Effect.fnUntraced(function* (
  books: Books,
  next: Subscription,
  old: Subscription,
) {
  const payment = next.nextPayment === null ? null : yield* books.payment(next.nextPayment);
  if (!payment?.deal) return [];
  const starts = Math.max(books.now, old.paidUntil);
  const calendar = { from: starts, periods: 1 };
  const until = endOf(calendar, next.every, books.timeZone);
  return [
    books.unchanged("payments_subscriptions", next),
    books.update("payments", payment.id, {
      deal: { ...payment.deal, starts, until, calendar },
    }),
    ...(yield* saveSubscription(books, next, {
      startsAt: starts,
      countedFrom: starts,
      paidFrom: starts,
      paidUntil: starts,
    })),
  ];
});
