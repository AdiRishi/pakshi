import { newSecret } from "@repo/definition";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { together, type Change } from "../books/change.ts";
import { nameFor } from "../books/names.ts";
import { recordFor, recordOf, type Deal, type Payment, type Subscription } from "../books/rows.ts";
import { buyerOf, runningPlansOf } from "../books/running-plans.ts";
import type { SavedMethod } from "../provider/index.ts";
import { giveBack } from "../refunding/give-back.ts";
import { take, totalOf } from "../rules/money.ts";
import { decide } from "../rules/taking-over.ts";
import { NotAsAgreed } from "../settling/not-as-agreed.ts";
import { siteTimeZone } from "../site.ts";
import { changeAccess, endAccess, giveAccess } from "./access.ts";
import { periodOf, periodUntilReplaced, periodWhileCharging } from "./calendar.ts";
import { saveNewSubscription, saveSubscription } from "./saving.ts";
import { closeNextPayment, closeUnpaid, stopRenewing } from "./stop.ts";

/** Who charges the next period, and with what. */
export interface Collector {
  readonly provider: string;
  readonly account: string;
  readonly method: SavedMethod | null;
}

/** Moves what unused time was worth from the payment that brought it to the one that uses it. */
export const moveCredit = Effect.fnUntraced(function* (
  payment: string,
  credits: readonly { readonly from: string; readonly amount: number }[],
) {
  const { sql, holdings } = yield* Books;
  const all = yield* holdings(credits.map(({ from }) => from));
  const moves = yield* Effect.forEach(credits, ({ from, amount }) => {
    const there = all.get(from) ?? [];
    return totalOf(there) < amount
      ? new NotAsAgreed({ why: "the credit went back in the meantime" })
      : Effect.succeed(take(there, amount).map((part) => ({ ...part, from })));
  });
  return moves.flat().flatMap(({ from, source, amount }) => [
    sql<object>`UPDATE payments_holdings SET amount = amount - ${amount}
      WHERE payment_id = ${from} AND source = ${source}`,
    sql<object>`INSERT INTO payments_holdings (payment_id, source, amount)
      VALUES (${payment}, ${source}, ${amount})
      ON CONFLICT (payment_id, source) DO UPDATE SET amount = amount + excluded.amount`,
  ]);
});

/** The plans that a deal stops, as they are now. It fails if the deal no longer holds. */
const stoppedBy = Effect.fnUntraced(function* (
  payment: Payment,
  deal: Deal,
  every: NonNullable<Payment["every"]>,
) {
  const now = yield* Clock.currentTimeMillis;
  const buyer = buyerOf(payment);
  const { subscriptions, plans } = yield* runningPlansOf(buyer, recordFor(payment), now);
  const decision = decide(
    {
      opens: payment.opens,
      record: recordFor(payment),
      amount: payment.price,
      currency: payment.currency,
      every,
      buyer,
      creates: payment.creates.length > 0,
    },
    plans,
    { now, timeZone: yield* siteTimeZone, owns: {}, least: 0 },
  );
  if (decision.kind !== "begins")
    return yield* new NotAsAgreed({ why: "they have this plan already" });
  if (decision.stops.some(({ id }) => !deal.stops.some((stop) => stop.id === id)))
    return yield* new NotAsAgreed({ why: "another plan for the same thing began in the meantime" });

  const found = yield* Effect.forEach(deal.stops, ({ id, renewsAs, at, credit }) => {
    const old = subscriptions.get(id);
    const still = old?.state === "active" && (old.replacedBy ?? old.id) === renewsAs;
    // Its renewal arrived in the meantime, and nobody has counted that money as credit.
    const wasRenewed = credit > 0 && still && old.paidFrom > at;
    if (still && !wasRenewed)
      return Effect.succeed({ old, waiting: subscriptions.get(renewsAs), at, credit });
    if (credit > 0)
      return new NotAsAgreed({ why: "the plan that it replaces changed in the meantime" });
    return Effect.succeed(null);
  });
  return found.filter((stop) => stop !== null);
});

/**
 * Starts the plan that a payment is the first one of, or writes down that it starts later. The older
 * plans that it replaces stop in the same batch.
 */
export const beginPlan = Effect.fnUntraced(function* (
  payment: Payment,
  deal: Deal,
  collector: Collector | null,
) {
  const { sql, subscriptions } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  if (payment.every === null)
    return yield* Effect.die(new Error(`Payment ${payment.id} isn't for a plan.`));
  const stops = yield* stoppedBy(payment, deal, payment.every);
  const record = recordFor(payment) ?? payment.creates[0] ?? null;
  const inherits = stops.some(
    ({ old, waiting }) =>
      recordOf(old)?.id === record?.id && (old.madeRecord || waiting?.madeRecord === true),
  );

  const { waits } = deal;
  const subscription: Subscription = {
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
    state: waits ? "waiting" : "active",
    renews: true,
    startsAt: deal.starts,
    countedFrom: waits ? deal.starts : deal.calendar.from,
    periods: waits ? 0 : deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: waits ? deal.starts : deal.until,
    lastPayment: waits ? null : payment.id,
    nextPayment: waits ? payment.id : null,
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
  };
  const changes: Change[] = [yield* saveNewSubscription(subscription)];
  if (!waits)
    changes.push(
      together(
        yield* giveAccess(subscription, periodOf(subscription)),
        yield* moveCredit(
          payment.id,
          stops.flatMap(({ old, credit }) =>
            credit > 0 ? [{ from: old.lastPayment ?? "", amount: credit }] : [],
          ),
        ),
      ),
    );

  for (const { old, at } of stops) {
    const stopsNow = !waits && at <= now;
    // Money that is on its way counts only if the deal gives the time that it pays for to the old plan.
    const { closed, isOnItsWay } = yield* closeUnpaid(old, !stopsNow && at > old.paidUntil);
    const period = isOnItsWay ? periodWhileCharging(old, now) : periodUntilReplaced(old);
    changes.push(
      together(
        yield* saveSubscription(old, {
          replacedBy: subscription.id,
          changing: null,
          ...(stopsNow && { state: "replaced", endedAt: now }),
        }),
        closed,
        stopsNow ? yield* endAccess(old, "not_renewed") : yield* changeAccess(old, period),
      ),
    );
  }
  // A plan that waited for the same ones never starts.
  const waitingPlans = new Map(
    stops.flatMap(({ old, waiting }) =>
      waiting && waiting.id !== old.id ? [[waiting.id, waiting] as const] : [],
    ),
  );
  for (const waiting of waitingPlans.values())
    changes.push(
      together(
        subscriptions.change(waiting, {
          state: "replaced",
          replacedBy: subscription.id,
          endedAt: now,
          nextAt: null,
        }),
        yield* closeNextPayment(waiting),
        waiting.lastPayment !== null &&
          (yield* giveBack(waiting.lastPayment, "Another plan took its place before it began.")),
      ),
    );
  const cancelled = yield* subscriptions.find(sql`${sql.in("id", [...deal.cancels, ""])}
    AND state IN ('active', 'waiting') AND renews = 1`);
  for (const old of cancelled) changes.push(yield* stopRenewing(old));
  return { change: together(changes), subscription };
});
