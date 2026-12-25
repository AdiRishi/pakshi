import { Access } from "@repo/access";
import { Records } from "@repo/data";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together, type Change } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import {
  newRefund,
  recordFor,
  type Attempt,
  type Deal,
  type Payment,
  type Subscription,
} from "../books/rows.ts";
import { Goods, soldBy } from "../goods.ts";
import { actAt } from "../jobs.ts";
import type { SavedMethod } from "../provider/index.ts";
import { announce } from "../receipts/announce.ts";
import { changeAccess, endAccess } from "../renewing/access.ts";
import { beginPlan, moveCredit, type Collector } from "../renewing/begin.ts";
import { periodOf } from "../renewing/calendar.ts";
import { saveSubscription } from "../renewing/saving.ts";
import { isExpected } from "../rules/attempts.ts";
import { covers, opensOf } from "../rules/opens.ts";
import { NotAsAgreed } from "./not-as-agreed.ts";
import { freePlaces } from "./places.ts";

/** Money that a provider has for us. */
export interface Arrived {
  readonly attempt: Attempt;
  readonly at: number;
  readonly reference: string;
  readonly method: SavedMethod | null;
}

/** Writes down that the money of an attempt is there. */
const attemptIsPaid = Effect.fnUntraced(function* ({ attempt, at, reference }: Arrived) {
  const { sql, attempts } = yield* Books;
  return together(
    attempts.change(attempt, { state: "paid", paidAt: at, reference, lookAt: null }),
    sql`UPDATE payments_subscriptions SET changing = NULL, version = version + 1
      WHERE changing = ${attempt.id}`,
  );
});

/**
 * Everything that happens when a payment is paid, as one batch: the money is written down, records
 * are saved, access opens and plans change. `arrived` is `null` if there was nothing to charge.
 */
export const deliver = Effect.fnUntraced(function* (
  payment: Payment,
  arrived: Arrived | null,
  deal: Deal | null,
) {
  const { sql, payments, note } = yield* Books;
  const records = yield* Records;
  if (payment.state === "paid") return yield* new NotAsAgreed({ why: "it was paid already" });
  if (payment.state === "closed")
    return yield* new NotAsAgreed({ why: "it was cancelled in the meantime" });
  if (arrived && arrived.attempt.terms !== payment.terms)
    return yield* new NotAsAgreed({ why: "the price or the thing changed in the meantime" });

  const amount = arrived?.attempt.amount ?? 0;
  const paidAt = arrived?.at ?? (yield* Clock.currentTimeMillis);
  const sold = soldBy(payment);
  const { subscriptionId, change } = yield* deliverPlanOrAccess(payment, arrived, deal);
  const about = { payment: payment.id, subscription: subscriptionId };
  const saved = together(
    payments.unchanged(payment),
    arrived && (yield* attemptIsPaid(arrived)),
    amount > 0 &&
      sql`INSERT INTO payments_holdings (payment_id, source, amount)
        VALUES (${payment.id}, ${payment.id}, ${amount})`,
    change,
    sold && (yield* (yield* Goods).deliver(sold, paidAt)),
    payment.creates.length > 0 && (yield* records.keep(payment.creates, null)),
    payment.creates.map(
      ({ collection, id }) => sql`INSERT INTO payments_created (payment_id, collection, record_id)
        VALUES (${payment.id}, ${collection}, ${id})`,
    ),
  );
  if (payment.every !== null && payment.subscriptionId === null && deal?.waits)
    return together(
      saved,
      payments.update(payment.id, { state: "waiting", amount: deal.due, deal, subscriptionId }),
      yield* note(about, "They took a plan that starts later."),
      yield* announce("starts_later", [payment.id], about),
    );
  return together(
    saved,
    payments.update(payment.id, {
      state: "paid",
      amount,
      credit: deal?.stops.reduce((sum, stop) => sum + stop.credit, 0) ?? 0,
      paidAt,
      paidBy: arrived?.attempt.id ?? null,
      failedAt: null,
      heldUntil: null,
      subscriptionId,
    }),
    yield* note(about, arrived ? "The money arrived." : "There was nothing to charge."),
    yield* announce("paid", [payment.id], about),
  );
});

/** What somebody gets for the money, besides the records that it creates. */
const deliverPlanOrAccess = Effect.fnUntraced(function* (
  payment: Payment,
  arrived: Arrived | null,
  deal: Deal | null,
) {
  if (payment.every === null) return { subscriptionId: null, change: yield* openOnce(payment) };
  if (!deal) return yield* Effect.die(new Error(`Payment ${payment.id} has no deal.`));
  const collector = arrived && {
    provider: arrived.attempt.provider,
    account: arrived.attempt.account,
    method: arrived.method,
  };
  if (payment.subscriptionId === null) {
    const { change, subscription } = yield* beginPlan(payment, deal, collector);
    return { subscriptionId: subscription.id, change };
  }
  const { subscriptions } = yield* Books;
  const one = yield* subscriptions.one(payment.subscriptionId);
  if (!one) return yield* Effect.die(new Error(`Payment ${payment.id} renews nothing.`));
  return { subscriptionId: one.id, change: yield* renew(one, payment, deal, collector) };
});

const openOnce = Effect.fnUntraced(function* (payment: Payment) {
  const { id, accountId, opens, opensUntil } = payment;
  if (!opens || accountId === null) return [];
  const access = yield* Access;
  const onlyOpens = !payment.creates.length && !recordFor(payment);
  if (onlyOpens && payment.price > 0 && covers(opensOf(yield* access.forGood(accountId)), opens))
    return yield* new NotAsAgreed({ why: "they have this for good already" });
  const until = opensUntil === null ? null : new Date(opensUntil);
  return yield* access.give({ accountId, kind: "payment", id }, opens, { until });
});

/** Pays the next period of a plan, or the first one of a plan that waited. */
const renew = Effect.fnUntraced(function* (
  one: Subscription,
  payment: Payment,
  deal: Deal,
  collector: Collector | null,
) {
  if (one.state === "ended" || one.state === "replaced" || one.nextPayment !== payment.id)
    return yield* new NotAsAgreed({ why: "the subscription was over" });
  const { sql, subscriptions } = yield* Books;
  const olds = deal.stops.length
    ? yield* subscriptions.find(sql`replaced_by = ${one.id} AND state = 'active'`)
    : [];
  const credits = deal.stops
    .filter(({ credit }) => credit > 0)
    .map(({ id, credit }) => ({ credit, old: olds.find((found) => found.id === id) }));
  const paid = {
    countedFrom: deal.calendar.from,
    periods: deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: deal.until,
  };
  const changes: Change[] = [
    yield* saveSubscription(one, {
      ...paid,
      lastPayment: payment.id,
      nextPayment: null,
      failedAt: null,
      failures: 0,
      reminders: 0,
      needsBuyer: false,
      ...(collector?.method && { ...collector, method: collector.method }),
    }),
    together(
      yield* moveCredit(
        payment.id,
        credits.map(({ old, credit }) => ({ from: old?.lastPayment ?? "", amount: credit })),
      ),
    ),
  ];
  // Those whose time was longer than that of the plan they waited for stop now that it is paid.
  for (const { old } of credits)
    if (old)
      changes.push(
        together(
          yield* saveSubscription(old, {
            state: "replaced",
            endedAt: yield* Clock.currentTimeMillis,
          }),
          yield* endAccess(old, "not_renewed"),
        ),
      );
  return together(
    changes,
    one.state === "active" && (yield* changeAccess(one, periodOf({ ...one, ...paid }))),
  );
});

/**
 * Money that nobody can deliver anything for goes back, all of it. If the payment was waiting for
 * it, that is written down as paid and refunded.
 */
export const refundAtOnce = Effect.fnUntraced(function* (
  payment: Payment,
  arrived: Arrived,
  why: string,
) {
  const { payments, refunds, note } = yield* Books;
  const { attempt, at } = arrived;
  const { amount, currency } = attempt;
  const now = yield* Clock.currentTimeMillis;
  const id = yield* nameFor("refund", attempt.id, "all");
  const about = { payment: payment.id, subscription: payment.subscriptionId };
  return together(
    payments.unchanged(payment),
    yield* attemptIsPaid(arrived),
    isExpected(payment, attempt) && [
      payments.update(payment.id, {
        state: "paid",
        amount,
        refunded: amount,
        paidAt: at,
        paidBy: attempt.id,
        heldUntil: null,
      }),
      yield* freePlaces(payment),
    ],
    amount > 0 && [
      refunds.insert(
        newRefund({
          id,
          request: id,
          paymentId: payment.id,
          source: payment.id,
          attemptId: attempt.id,
          amount,
          currency,
          kind: "undelivered",
          why: `The money arrived, but ${why}.`,
          lookAt: now,
          createdAt: now,
        }),
      ),
      yield* actAt("refund", id),
      yield* announce("came_too_late", [attempt.id], about, { amount }),
    ],
    yield* note(about, `The money arrived, but ${why}. All of it goes back.`),
  );
});
