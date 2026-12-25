import { Access } from "@repo/access";
import { Records } from "@repo/data";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import {
  recordFor,
  type Attempt,
  type Deal,
  type Payment,
  type Subscription,
} from "../books/rows.ts";
import { actAt } from "../jobs.ts";
import type { SavedMethod } from "../provider/index.ts";
import { beginPlan, moveCredit } from "../renewing/begin.ts";
import { periodOf } from "../renewing/calendar.ts";
import { reasonFor, saveSubscription } from "../renewing/saving.ts";
import { covers, opensOf } from "../rules/opens.ts";
import { NotAsAgreed } from "./not-as-agreed.ts";

/** Money that a provider has for us. */
export interface Arrived {
  readonly attempt: Attempt;
  readonly at: number;
  readonly reference: string;
  readonly method: SavedMethod | null;
}

/**
 * Everything that happens when a payment is paid, as one batch: the money is written down, records
 * are saved, access opens and plans change. `arrived` is `null` if there was nothing to charge.
 */
export const deliver = Effect.fnUntraced(function* (
  books: Books,
  payment: Payment,
  arrived: Arrived | null,
  deal: Deal | null,
) {
  const { sql, now, unchanged, update, attemptUnchanged, note } = books;
  const records = yield* Records;
  if (payment.state === "paid") return yield* new NotAsAgreed({ why: "it was paid already" });
  if (payment.state === "closed")
    return yield* new NotAsAgreed({ why: "it was cancelled in the meantime" });
  if (arrived && arrived.attempt.terms !== payment.terms)
    return yield* new NotAsAgreed({ why: "the price or the thing changed in the meantime" });

  const amount = arrived?.attempt.amount ?? 0;
  const credit = deal?.stops.reduce((sum, stop) => sum + stop.credit, 0) ?? 0;
  const paidAt = arrived?.at ?? now;
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  const news = yield* nameFor("news", payment.id, "paid");
  const later = yield* nameFor("news", payment.id, "starts_later");
  const statements: Statement<object>[] = [
    unchanged("payments", payment),
    ...(arrived
      ? [
          attemptUnchanged(arrived.attempt),
          update("payments_attempts", arrived.attempt.id, {
            state: "paid",
            paidAt: arrived.at,
            reference: arrived.reference,
            lookAt: null,
          }),
          sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
            WHERE changing = ${arrived.attempt.id}`,
        ]
      : []),
    ...(amount > 0
      ? [
          sql`INSERT INTO payments_holdings (payment_id, source, amount)
            VALUES (${payment.id}, ${payment.id}, ${amount})`,
        ]
      : []),
  ];

  const collector = arrived && {
    provider: arrived.attempt.provider,
    account: arrived.attempt.account,
    method: arrived.method,
  };
  let subscriptionId = payment.subscriptionId;
  /** They took a plan that starts later, and nothing was charged. */
  const startsLater = payment.every !== null && subscriptionId === null && deal?.waits === true;
  if (payment.every === null) {
    statements.push(...(yield* openOnce(payment)));
  } else if (payment.subscriptionId === null) {
    if (!deal) return yield* Effect.die(new Error(`Payment ${payment.id} has no deal.`));
    const begun = yield* beginPlan(books, payment, deal, collector);
    statements.push(...begun.statements);
    subscriptionId = begun.subscription.id;
  } else {
    const renewed = yield* books.subscription(payment.subscriptionId);
    if (!renewed || !deal)
      return yield* Effect.die(new Error(`Payment ${payment.id} renews nothing.`));
    statements.push(...(yield* renew(books, renewed, payment, deal, collector)));
  }

  if (payment.creates.length)
    statements.push(
      ...(yield* records.keep(payment.creates, null)),
      ...payment.creates.map(
        ({ collection, id }) => sql`INSERT INTO payments_created (payment_id, collection, record_id)
          VALUES (${payment.id}, ${collection}, ${id})`,
      ),
    );
  if (startsLater)
    return [
      ...statements,
      update("payments", payment.id, { state: "waiting", amount: deal.due, deal, subscriptionId }),
      note({ ...about, subscription: subscriptionId }, "They took a plan that starts later."),
      books.news(later, "starts_later", { ...about, subscription: subscriptionId }, {}),
      yield* actAt("news", later),
    ];
  statements.push(
    update("payments", payment.id, {
      state: "paid",
      amount,
      credit,
      paidAt,
      paidBy: arrived?.attempt.id ?? null,
      failedAt: null,
      heldUntil: null,
      subscriptionId,
    }),
    note(
      { ...about, subscription: subscriptionId },
      arrived ? "The money arrived." : "There was nothing to charge.",
    ),
    books.news(news, "paid", { ...about, subscription: subscriptionId }, {}),
    yield* actAt("news", news),
  );
  return statements;
});

const openOnce = Effect.fnUntraced(function* (payment: Payment) {
  if (!payment.opens || payment.accountId === null) return [];
  const access = yield* Access;
  const { id, accountId, opens, opensUntil } = payment;
  const onlyOpens = !payment.creates.length && !recordFor(payment);
  if (onlyOpens && payment.price > 0 && covers(opensOf(yield* access.forGood(accountId)), opens))
    return yield* new NotAsAgreed({ why: "they have this for good already" });
  const until = opensUntil === null ? null : new Date(opensUntil);
  return yield* access.give({ accountId, kind: "payment", id }, opens, { until });
});

/** Pays the next period of a plan, or the first one of a plan that waited. */
const renew = Effect.fnUntraced(function* (
  books: Books,
  one: Subscription,
  payment: Payment,
  deal: Deal,
  collector: Parameters<typeof beginPlan>[3],
) {
  if (one.state === "ended" || one.state === "replaced" || one.nextPayment !== payment.id)
    return yield* new NotAsAgreed({ why: "the subscription was over" });
  const access = yield* Access;
  const olds = deal.stops.length
    ? yield* books.subscriptions(books.sql`replaced_by = ${one.id} AND state = 'active'`)
    : [];
  const credits = deal.stops.flatMap(({ id, credit }) => {
    const old = olds.find((found) => found.id === id);
    return credit > 0 ? [{ from: old?.lastPayment ?? "", amount: credit }] : [];
  });
  const paid: Subscription = {
    ...one,
    countedFrom: deal.calendar.from,
    periods: deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: deal.until,
  };
  const method = collector?.method
    ? { provider: collector.provider, account: collector.account, method: collector.method }
    : {};
  const statements = [
    books.unchanged("payments_subscriptions", one),
    ...(yield* saveSubscription(books, one, {
      countedFrom: paid.countedFrom,
      periods: paid.periods,
      paidFrom: paid.paidFrom,
      paidUntil: paid.paidUntil,
      lastPayment: payment.id,
      nextPayment: null,
      failedAt: null,
      failures: 0,
      reminders: 0,
      needsBuyer: false,
      ...method,
    })),
    ...(yield* moveCredit(books, payment.id, credits)),
  ];
  // Those whose time was longer than that of the plan they waited for stop now that it is paid.
  for (const old of olds.filter(
    ({ id }) => credits.length > 0 && deal.stops.some((stop) => stop.id === id && stop.credit > 0),
  ))
    statements.push(
      books.unchanged("payments_subscriptions", old),
      ...(yield* saveSubscription(books, old, { state: "replaced", endedAt: books.now })),
      ...(old.accountId !== null && old.opens
        ? yield* access.end(reasonFor(old.accountId, old.id), "not_renewed")
        : []),
    );
  if (one.state === "active" && one.accountId !== null && one.opens)
    statements.push(...(yield* access.change(reasonFor(one.accountId, one.id), periodOf(paid))));
  return statements;
});

/**
 * Money that nobody can deliver anything for goes back, all of it. If it was for this payment and
 * not a second time, the payment is written down as paid and refunded.
 */
export const refundAtOnce = Effect.fnUntraced(function* (
  books: Books,
  payment: Payment,
  { attempt, at, reference }: Arrived,
  why: string,
) {
  const { now, unchanged, update, insert, attemptUnchanged, sql, note } = books;
  const records = yield* Records;
  const id = yield* nameFor("refund", attempt.id, "all");
  const counts =
    payment.state !== "paid" && payment.state !== "closed" && payment.terms === attempt.terms;
  const news = yield* nameFor("news", attempt.id, "came_too_late");
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  return [
    unchanged("payments", payment),
    attemptUnchanged(attempt),
    update("payments_attempts", attempt.id, { state: "paid", paidAt: at, reference, lookAt: null }),
    sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
      WHERE changing = ${attempt.id}`,
    ...(counts
      ? [
          update("payments", payment.id, {
            state: "paid",
            amount: attempt.amount,
            refunded: attempt.amount,
            paidAt: at,
            paidBy: attempt.id,
            closedBecause: "came_too_late",
            heldUntil: null,
          }),
          ...(yield* records.release(payment.creates).pipe(
            // The site no longer has this collection, so nothing holds a place there either.
            Effect.catchTag("Refusal", () => Effect.succeed([])),
          )),
        ]
      : []),
    ...(attempt.amount > 0
      ? [
          insert("payments_refunds", {
            id,
            request: id,
            paymentId: payment.id,
            source: payment.id,
            attemptId: attempt.id,
            amount: attempt.amount,
            currency: attempt.currency,
            why,
            target: null,
            once: null,
            asked: null,
            state: "asked",
            name: id,
            tries: 0,
            reason: null,
            lookAt: now,
            createdAt: now,
            doneAt: null,
          }),
          yield* actAt("refund", id),
          books.news(news, "came_too_late", about, { amount: attempt.amount }),
          yield* actAt("news", news),
        ]
      : []),
    note(about, `The money arrived, but ${why}. All of it goes back.`),
  ];
});
