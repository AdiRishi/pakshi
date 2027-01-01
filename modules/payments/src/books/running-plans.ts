import { Call, isOneOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { totalOf } from "../rules/money.ts";
import { hasBegun, isPaidUp, withoutPause } from "../rules/renewals.ts";
import {
  isSameBuyer,
  type Buyer,
  type NewPlan,
  type RecordName,
  type RunningPlan,
} from "../rules/taking-over.ts";
import { siteTimeZone } from "../site.ts";
import { Books } from "./books.ts";
import { recordFor, recordOf, type Payment, type Subscription } from "./rows.ts";

export const buyerOf = ({
  accountId,
  buyerEmail,
}: Pick<Payment, "accountId" | "buyerEmail">): Buyer => ({ accountId, email: buyerEmail });

/** The plan that a payment would begin. */
export const newPlanOf = (payment: Payment, every: NewPlan["every"]): NewPlan => ({
  opens: payment.opens,
  record: recordFor(payment),
  once: payment.once,
  amount: payment.price,
  first: payment.firstPrice,
  currency: payment.currency,
  every,
  times: payment.times,
  creates: payment.creates.length > 0,
  buyer: buyerOf(payment),
});

/** The plans of a buyer, and that of anybody for the same record, as they stand at a moment. */
export const runningPlansOf = Effect.fnUntraced(function* (
  buyer: Buyer,
  record: RecordName | null,
  at: number,
) {
  const { sql, subscriptions, payments, holdings } = yield* Books;
  const timeZone = yield* siteTimeZone;
  const byAddress =
    buyer.accountId !== null && (yield* Call).release.definition.accounts?.join === "app"
      ? null
      : (buyer.email?.toLowerCase() ?? null);
  const found = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND (
    account_id = ${buyer.accountId} OR lower(buyer_email) = ${byAddress}
    OR (record_collection = ${record?.collection ?? null} AND record_id = ${record?.id ?? null}))`);
  // Those that wait for each other can have different buyers.
  const ids = found.map(({ id }) => id);
  const linked = yield* subscriptions.find(sql`state IN ('active', 'waiting') AND (
    ${isOneOf(sql, "replaced_by", ids)}
    OR ${isOneOf(
      sql,
      "id",
      found.flatMap(({ replacedBy }) => replacedBy ?? []),
    )})`);
  const all = new Map(
    [...found, ...linked].map((one) => [one.id, withoutPause(one, { now: at, timeZone })]),
  );

  const paying = yield* payments.find(sql`state = 'processing' AND
    ${isOneOf(
      sql,
      "id",
      [...all.values()].flatMap(({ nextPayment }) => nextPayment ?? []),
    )}`);
  const onItsWay = new Map(paying.map(({ id, deal }) => [id, deal?.until]));
  const lasts = [...all.values()].flatMap(({ lastPayment }) => lastPayment ?? []);
  const held = yield* holdings.of(lasts);
  const paid = new Map(
    (yield* payments.find(isOneOf(sql, "id", lasts))).map((one) => [one.id, one]),
  );
  /** A fee for joining bought no time, so a first price above the usual one counts as the usual one. */
  const worthOf = ({ lastPayment, price }: Subscription) => {
    const worth = totalOf(held.get(lastPayment ?? "") ?? []);
    const usedCredit = (paid.get(lastPayment ?? "")?.credit ?? 0) > 0;
    return usedCredit ? worth : Math.min(worth, price);
  };

  const plans = [...all.values()].flatMap((one): RunningPlan[] => {
    // What is all paid is theirs, so it is no plan that another one could take over from.
    if (one.state !== "active" || isPaidUp(one)) return [];
    const renewal = one.replacedBy === null ? one : all.get(one.replacedBy);
    // It runs out beside a plan that has started already, and nobody pays for it again.
    const terms = renewal?.state === "waiting" || renewal === one ? renewal : null;
    if (!terms) return [];
    const pendingUntil = one.nextPayment === null ? undefined : onItsWay.get(one.nextPayment);
    const coming = pendingUntil !== undefined && hasBegun(one, at);
    const calendar = { from: one.countedFrom, periods: one.periods };
    const paidUntil = coming ? pendingUntil : one.paidUntil;
    return [
      {
        ...termsOf(terms),
        id: one.id,
        renewsAs: terms.id,
        renews: terms.renews,
        lastPaymentFailed: one.failedAt !== null,
        paid: {
          opens: one.opens,
          every: one.every,
          calendar,
          from: one.paidFrom,
          until: paidUntil,
          worth: worthOf(one),
          onItsWay: coming,
          buyer: buyerOf(one),
          currency: one.currency,
        },
      },
    ];
  });
  return {
    subscriptions: all,
    plans: plans.filter(
      (plan) =>
        isSameBuyer(buyer, plan.buyer) ||
        isSameBuyer(buyer, plan.paid.buyer) ||
        (record !== null &&
          plan.record?.collection === record.collection &&
          plan.record.id === record.id),
    ),
  };
});

const termsOf = (one: Subscription) => ({
  opens: one.opens,
  record: recordOf(one),
  once: one.once,
  amount: one.price,
  currency: one.currency,
  every: one.every,
  times: one.times,
  buyer: buyerOf(one),
});
