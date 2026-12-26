import type { Period } from "@repo/access";
import { day } from "@repo/definition/values";
import { rulesOf } from "@repo/invoices/rules";
import * as Effect from "effect/Effect";

import type { Subscription } from "../books/rows.ts";
import { chargesAlone, Providers, providerNameFor } from "../providers.ts";
import { graceDays, isPaidUp, nextStep, noticeFor } from "../rules/renewals.ts";

/**
 * Hours that a charge without the buyer takes, or `null` if they pay the next one themselves. That is
 * also so when the site moved to another provider or account, where the saved card is unknown.
 */
export const hoursToCharge = Effect.fnUntraced(function* (one: Subscription) {
  if (!one.method || one.needsBuyer) return null;
  const name = yield* providerNameFor(one.currency);
  const provider = yield* (yield* Providers).get(name);
  if (name !== one.provider || provider.account !== one.account) return null;
  const { price: minorUnits, currency } = one;
  return chargesAlone(provider, { minorUnits, currency })?.takesHours ?? null;
});

/** How long before a charge its buyer hears of it. */
export const noticeOf = ({ every, buyerPlace }: Pick<Subscription, "every" | "buyerPlace">) =>
  noticeFor(every, rulesOf(buyerPlace?.country ?? "").noticeOfYear);

/** What happens next to a subscription. */
export const stepOf = (one: Subscription, takesHours: number | null) =>
  nextStep({
    ...one,
    takesHours,
    notice: noticeOf(one),
    isReplaced: one.replacedBy !== null,
    isPaused: one.paused,
    startsAt: one.state === "waiting" ? one.startsAt : null,
  });

/** Later than anybody decides. `null` would mean that they own it for good. */
const undecided = Date.UTC(9999, 0);

type Paid = Pick<
  Subscription,
  "startsAt" | "paidUntil" | "pausedUntil" | "renews" | "paused" | "times" | "timesPaid"
>;

/**
 * How long access lasts: what is paid, and a week more while a card that failed is tried again. While
 * staff have to decide, it stays open, and during a pause it is closed. Once the last part of a price is paid, for good.
 */
export function periodOf(one: Paid): Period {
  if (isPaidUp(one)) return { until: null };
  if (one.pausedUntil !== null) return { until: new Date(one.startsAt), closesAs: "removed" };
  const until = new Date(one.paidUntil);
  const late = one.paused ? undecided : one.paidUntil + graceDays * day;
  return {
    until,
    closesAt: new Date(one.renews ? late : one.paidUntil),
    closesAs: one.renews ? "payment_failed" : "not_renewed",
  };
}
/**
 * The clock ends this access when the next plan takes its place, and it can be late. So it stays open
 * for longer, and nobody loses access between two plans.
 */
export const periodUntilReplaced = ({ paidUntil }: Pick<Subscription, "paidUntil">): Period => ({
  until: new Date(paidUntil),
  closesAt: new Date(paidUntil + graceDays * day),
  closesAs: "not_renewed",
});
/** While a charge is on its way, nobody knows yet when access ends. */
export const periodWhileCharging = (
  { paidUntil }: Pick<Subscription, "paidUntil">,
  now: number,
): Period => ({
  until: new Date(paidUntil),
  closesAt: new Date(Math.max(paidUntil, now) + 30 * day),
  closesAs: "payment_failed",
});
