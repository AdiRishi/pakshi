import { newSecret } from "@repo/definition/values";
import { isOneOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import { nameFor } from "../books/names.ts";
import {
  recordFor,
  recordOf,
  recurringTerms,
  type Deal,
  type Payment,
  type Subscription,
} from "../books/rows.ts";
import { buyerOf, newPlanOf, runningPlansOf } from "../books/running-plans.ts";
import type { ProviderSchedules, SavedMethod } from "../provider/index.ts";
import { giveBack } from "../refunding/give-back.ts";
import { take, totalOf } from "../rules/money.ts";
import { wantsWarning } from "../rules/renewals.ts";
import { decide } from "../rules/taking-over.ts";
import { NotAsAgreed } from "../settling/not-as-agreed.ts";
import { siteTimeZone } from "../site.ts";
import { needsAccount } from "../starting/buyer.ts";
import { saleOf } from "../starting/sale.ts";
import { changeAccess, endAccess, giveAccess } from "./access.ts";
import { noticeOf, periodOf, periodUntilReplaced, periodWhileCharging } from "./calendar.ts";
import { saveNewSubscription, saveSubscription } from "./saving.ts";
import { closeNextPayment, closeUnpaid, stopRenewing } from "./stop.ts";

/** Who charges the next period, and with what. */
export interface Collector {
  readonly provider: string;
  readonly account: string;
  readonly method: SavedMethod | null;
  readonly approvedBy: string | null;
  readonly schedules?: ProviderSchedules;
}

/** Moves what unused time was worth from the payment that brought it to the one that uses it. */
export const moveCredit = Effect.fnUntraced(function* (
  payment: string,
  credits: readonly { readonly from: string; readonly amount: number }[],
) {
  const { holdings } = yield* Books;
  for (const { from, amount } of credits) {
    const there = (yield* holdings.of([from])).get(from) ?? [];
    if (totalOf(there) < amount) return yield* new NotAsAgreed({ because: "older_plan_changed" });
    for (const { source, amount: part } of take(there, amount)) {
      yield* holdings.take(from, source, part);
      yield* holdings.add(payment, source, part);
    }
  }
});

/** The plans that a deal stops, as they are now. It fails if the deal no longer holds. */
const stoppedBy = Effect.fnUntraced(function* (
  payment: Payment,
  deal: Deal,
  every: NonNullable<Payment["every"]>,
) {
  const now = yield* Clock.currentTimeMillis;
  const { subscriptions, plans } = yield* runningPlansOf(buyerOf(payment), recordFor(payment), now);
  const decision = decide(newPlanOf(payment, every), plans, {
    now,
    timeZone: yield* siteTimeZone,
    owns: {},
    least: 0,
  });
  if (decision.kind !== "begins") return yield* new NotAsAgreed({ because: "same_plan" });
  if (decision.stops.some(({ id }) => !deal.stops.some((stop) => stop.id === id)))
    return yield* new NotAsAgreed({ because: "other_plan" });

  const found = yield* Effect.forEach(deal.stops, ({ id, renewsAs, at, credit }) => {
    const old = subscriptions.get(id);
    const still = old?.state === "active" && (old.replacedBy ?? old.id) === renewsAs;
    // Its renewal arrived in the meantime, and nobody has counted that money as credit.
    const wasRenewed = credit > 0 && still && old.paidFrom > at;
    if (still && !wasRenewed)
      return Effect.succeed({ old, waiting: subscriptions.get(renewsAs), at, credit });
    if (credit > 0) return new NotAsAgreed({ because: "older_plan_changed" });
    return Effect.succeed(null);
  });
  return found.filter((stop) => stop !== null);
});

/**
 * After a restore, nobody may know who bought a plan. Then nobody could be told of the next charge or
 * stop it, or what they pay for isn't in their account.
 */
const mayRenew = Effect.fnUntraced(function* (payment: Payment, collector: Collector | null) {
  if (payment.accountId !== null) return true;
  if (payment.buyerEmail === null) return false;
  return !(collector?.method && (yield* needsAccount(saleOf(payment))));
});

/**
 * Starts the plan that a payment is the first one of, or writes down that it starts later. The older
 * plans that it replaces stop with it.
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
  const paid = deal.due + deal.stops.reduce((sum, { credit }) => sum + credit, 0);
  const renews = yield* mayRenew(payment, collector);
  const schedule =
    renews &&
    !waits &&
    payment.times === null &&
    collector?.method &&
    collector.schedules?.supports({
      amount: { minorUnits: payment.price, currency: payment.currency },
      every: payment.every,
      method: collector.method,
    })
      ? collector.schedules
      : null;
  const subscription: Subscription = {
    id: yield* nameFor("subscription", payment.terms),
    extension: payment.extension,
    secret: newSecret(20),
    ...recurringTerms(payment),
    every: payment.every,
    // A free first time is no part of the price.
    timesPaid: waits || paid === 0 ? 0 : 1,
    recordCollection: record?.collection ?? null,
    recordId: record?.id ?? null,
    once: payment.once,
    madeRecord: payment.creates.length > 0 || inherits,
    buyerName: payment.buyerName,
    nameIsGiven: payment.nameIsGiven,
    buyerEmail: payment.buyerEmail,
    buyerPlace: payment.buyerPlace,
    accountId: payment.accountId,
    guest: payment.guest,
    metadata: payment.metadata,
    language: payment.language,
    returnTo: payment.returnTo,
    state: waits ? "waiting" : "active",
    renews,
    scheduleZone: schedule ? (schedule.timeZone ?? (yield* siteTimeZone)) : null,
    scheduleReference: null,
    scheduleCheck: schedule ? now : null,
    startsAt: deal.starts,
    countedFrom: schedule ? deal.until : waits ? deal.starts : deal.calendar.from,
    periods: waits || schedule ? 0 : deal.calendar.periods,
    paidFrom: deal.starts,
    paidUntil: waits ? deal.starts : deal.until,
    lastPayment: waits ? null : payment.id,
    nextPayment: waits ? payment.id : null,
    provider: collector?.provider ?? null,
    account: collector?.account ?? null,
    method: collector?.method ?? null,
    approvedBy: collector?.approvedBy ?? null,
    failedAt: null,
    failures: 0,
    reminders: 0,
    warns: wantsWarning(
      { every: payment.every, paid, price: payment.price, waits },
      {
        until: waits ? deal.starts : deal.until,
        now,
        notice: noticeOf({ every: payment.every, buyerPlace: payment.buyerPlace }),
      },
    ),
    needsBuyer: false,
    paused: false,
    pausedUntil: null,
    owedSince: null,
    replacedBy: null,
    changing: null,
    endedBecause: null,
    endedAt: null,
    removed: null,
    nextAt: null,
    createdAt: now,
    version: 0,
  };
  yield* saveNewSubscription(subscription);
  if (!waits) {
    yield* giveAccess(subscription, periodOf(subscription));
    yield* moveCredit(
      payment.id,
      stops.flatMap(({ old, credit }) =>
        credit > 0 ? [{ from: old.lastPayment ?? "", amount: credit }] : [],
      ),
    );
  }

  for (const { old, at } of stops) {
    const stopsNow = !waits && at <= now;
    // Money that is on its way counts only if the deal gives the time that it pays for to the old plan.
    const isOnItsWay = yield* closeUnpaid(old, !stopsNow && at > old.paidUntil);
    yield* saveSubscription(old.id, {
      // Its pause is over with that, as `runningPlansOf` has worked it out.
      pausedUntil: null,
      countedFrom: old.countedFrom,
      periods: old.periods,
      paidFrom: old.paidFrom,
      paidUntil: old.paidUntil,
      replacedBy: subscription.id,
      changing: null,
      ...(stopsNow && { state: "replaced", endedAt: now }),
    });
    if (stopsNow) yield* endAccess(old, "not_renewed");
    else
      yield* changeAccess(
        old,
        isOnItsWay ? periodWhileCharging(old, now) : periodUntilReplaced(old),
      );
  }
  // A plan that waited for the same ones never starts.
  const waitingPlans = new Map(
    stops.flatMap(({ old, waiting }) =>
      waiting && waiting.id !== old.id ? [[waiting.id, waiting] as const] : [],
    ),
  );
  for (const waiting of waitingPlans.values()) {
    yield* subscriptions.update(waiting.id, {
      state: "replaced",
      replacedBy: subscription.id,
      endedAt: now,
      nextAt: null,
    });
    yield* closeNextPayment(waiting);
    if (waiting.lastPayment !== null)
      yield* giveBack(waiting.lastPayment, { _tag: "unusable", because: "other_plan" });
  }
  const cancelled = yield* subscriptions.find(sql`${isOneOf(sql, "id", deal.cancels)}
    AND state IN ('active', 'waiting') AND renews = 1`);
  for (const old of cancelled) yield* stopRenewing(old);
  return subscription.id;
});
