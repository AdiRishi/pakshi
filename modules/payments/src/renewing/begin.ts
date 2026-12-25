import { Access } from "@repo/access";
import { newSecret } from "@repo/definition";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import { recordFor, recordOf, type Deal, type Payment } from "../books/rows.ts";
import { buyerOf, runningPlansOf } from "../books/running-plans.ts";
import type { SavedMethod } from "../provider/index.ts";
import { take, totalOf } from "../rules/money.ts";
import { decide } from "../rules/taking-over.ts";
import { NotAsAgreed } from "../settling/not-as-agreed.ts";
import { periodOf, periodUntilReplaced, periodWhileCharging } from "./calendar.ts";
import { keepCard, reasonFor, saveSubscription, withNextStep } from "./saving.ts";
import { closeNextPayment, closeUnpaid, stopRenewing } from "./stop.ts";

/** Who charges the next period, and with what. */
export interface Collector {
  readonly provider: string;
  readonly account: string;
  readonly method: SavedMethod | null;
}

/** Moves what unused time was worth from the payment that brought it to the one that uses it. */
export const moveCredit = Effect.fnUntraced(function* (
  { sql, holdings }: Books,
  payment: string,
  credits: readonly { readonly from: string; readonly amount: number }[],
) {
  const all = yield* holdings(credits.map(({ from }) => from));
  const statements: Statement<object>[] = [];
  for (const { from, amount } of credits) {
    const there = all.get(from) ?? [];
    if (totalOf(there) < amount)
      return yield* new NotAsAgreed({ why: "the credit went back in the meantime" });
    for (const part of take(there, amount))
      statements.push(
        sql`UPDATE payments_holdings SET amount = amount - ${part.amount}
          WHERE payment_id = ${from} AND source = ${part.source}`,
        sql`INSERT INTO payments_holdings (payment_id, source, amount)
          VALUES (${payment}, ${part.source}, ${part.amount})
          ON CONFLICT (payment_id, source) DO UPDATE SET amount = amount + excluded.amount`,
      );
  }
  return statements;
});

/** The plans that a deal stops, as they are now. It fails if the deal no longer holds. */
const stoppedBy = Effect.fnUntraced(function* (
  books: Books,
  payment: Payment,
  deal: Deal,
  every: NonNullable<Payment["every"]>,
) {
  const { subscriptions, plans } = yield* runningPlansOf(
    books,
    buyerOf(payment),
    recordFor(payment),
  );
  const decision = decide(
    {
      opens: payment.opens,
      record: recordFor(payment),
      amount: payment.price,
      currency: payment.currency,
      every,
      buyer: buyerOf(payment),
      creates: payment.creates.length > 0,
    },
    plans,
    { now: books.now, timeZone: books.timeZone, owns: {}, least: 0 },
  );
  if (decision.kind !== "begins")
    return yield* new NotAsAgreed({ why: "they have this plan already" });
  if (decision.stops.some(({ id }) => !deal.stops.some((stop) => stop.id === id)))
    return yield* new NotAsAgreed({ why: "another plan for the same thing began in the meantime" });

  return yield* Effect.forEach(deal.stops, ({ id, renewsAs, at, credit }) => {
    const old = subscriptions.get(id);
    const still = old?.state === "active" && (old.replacedBy ?? old.id) === renewsAs;
    if (still) return Effect.succeed({ old, waiting: subscriptions.get(renewsAs), at, credit });
    if (credit > 0)
      return new NotAsAgreed({ why: "the plan that it replaces changed in the meantime" });
    return Effect.succeed(null);
  });
});

/**
 * Starts the plan that a payment is the first one of, or writes down that it starts later. The older plans
 * that it replaces stop in the same batch.
 */
export const beginPlan = Effect.fnUntraced(function* (
  books: Books,
  payment: Payment,
  deal: Deal,
  collector: Collector | null,
) {
  const { now, insert, update, unchanged } = books;
  const access = yield* Access;
  if (payment.every === null)
    return yield* Effect.die(new Error(`Payment ${payment.id} isn't for a plan.`));
  const all = yield* stoppedBy(books, payment, deal, payment.every);
  const stops = all.filter((stop) => stop !== null);
  const record = recordFor(payment) ?? payment.creates[0] ?? null;
  const inherits = stops.some(
    ({ old, waiting }) =>
      recordOf(old)?.id === record?.id && (old.madeRecord || waiting?.madeRecord === true),
  );

  const { row: subscription, job } = yield* withNextStep({
    id: yield* nameFor("subscription", payment.id),
    extension: payment.extension,
    secret: newSecret(20),
    title: payment.title,
    price: payment.price,
    currency: payment.currency,
    every: payment.every,
    opens: payment.opens,
    recordCollection: record?.collection ?? null,
    recordId: record?.id ?? null,
    madeRecord: payment.creates.length > 0 || inherits,
    buyerName: payment.buyerName,
    buyerEmail: payment.buyerEmail,
    accountId: payment.accountId,
    guest: payment.guest,
    metadata: payment.metadata,
    language: payment.language,
    returnTo: payment.returnTo,
    state: deal.waits ? "waiting" : "active",
    renews: true,
    startsAt: deal.starts,
    countedFrom: deal.waits ? deal.starts : deal.calendar.from,
    periods: deal.waits ? 0 : deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: deal.waits ? deal.starts : deal.until,
    lastPayment: deal.waits ? null : payment.id,
    nextPayment: deal.waits ? payment.id : null,
    provider: collector?.provider ?? null,
    account: collector?.account ?? null,
    method: collector?.method ?? null,
    failedAt: null,
    failures: 0,
    reminders: 0,
    needsBuyer: false,
    replacedBy: null,
    changing: null,
    endedBecause: null,
    endedAt: null,
    removed: null,
    nextAt: null,
    createdAt: now,
    version: 0,
  });

  const statements: Statement<object>[] = [
    insert("payments_subscriptions", subscription),
    ...keepCard(books.sql, subscription),
    ...job,
  ];
  if (!deal.waits) {
    if (payment.opens && payment.accountId !== null)
      statements.push(
        ...(yield* access.give(
          reasonFor(payment.accountId, subscription.id),
          payment.opens,
          periodOf(subscription),
        )),
      );
    statements.push(
      ...(yield* moveCredit(
        books,
        payment.id,
        stops.flatMap(({ old, credit }) =>
          credit > 0 ? [{ from: old.lastPayment ?? "", amount: credit }] : [],
        ),
      )),
    );
  }

  const waitingPlans = new Map(
    stops.flatMap(({ old, waiting }) =>
      waiting && waiting.id !== old.id ? [[waiting.id, waiting]] : [],
    ),
  );
  for (const { old, at } of stops) {
    statements.push(unchanged("payments_subscriptions", old));
    const stopsNow = !deal.waits && at <= now;
    const unpaid = stopsNow
      ? { statements: yield* closeNextPayment(books, old), isOnItsWay: false }
      : yield* closeUnpaid(books, old);
    statements.push(
      ...(yield* saveSubscription(books, old, {
        replacedBy: subscription.id,
        changing: null,
        ...(stopsNow && { state: "replaced", endedAt: now }),
      })),
      ...unpaid.statements,
    );
    if (old.accountId === null || !old.opens) continue;
    const reason = reasonFor(old.accountId, old.id);
    statements.push(
      ...(stopsNow
        ? yield* access.end(reason, "not_renewed")
        : yield* access.change(
            reason,
            unpaid.isOnItsWay ? periodWhileCharging(old, now) : periodUntilReplaced(old),
          )),
    );
  }
  // A plan that waited for the same ones never starts.
  for (const waiting of waitingPlans.values())
    statements.push(
      unchanged("payments_subscriptions", waiting),
      update("payments_subscriptions", waiting.id, {
        state: "replaced",
        replacedBy: subscription.id,
        endedAt: now,
        nextAt: null,
      }),
      ...(yield* closeNextPayment(books, waiting)),
    );
  for (const old of yield* books.subscriptions(
    books.sql`${books.sql.in("id", [...deal.cancels, ""])} AND state IN ('active', 'waiting')
      AND renews = 1`,
  ))
    statements.push(...(yield* stopRenewing(books, old)));
  return { statements, subscription };
});
