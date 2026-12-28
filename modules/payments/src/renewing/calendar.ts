import type { Period } from "@repo/access";
import { day } from "@repo/definition/values";
import { rulesOf } from "@repo/invoices/rules";
import * as Effect from "effect/Effect";

import { Books } from "../books/books.ts";
import type { Subscription } from "../books/rows.ts";
import { automaticRenewals, providerNameFor } from "../providers.ts";
import { graceDays, isPaidUp, nextStep, noticeFor } from "../rules/renewals.ts";

const byLink = { kind: "by_link" } as const;

export const mustStopSchedule = (one: Subscription) =>
  !one.renews || one.state !== "active" || one.replacedBy !== null || one.paused || one.needsBuyer;

/** A replacement can already have paid access while an older series is still collecting. */
export const awaitingCancellation = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Books;
  const pending = yield* sql`SELECT 1 FROM payments_subscriptions
    WHERE replaced_by = ${id} AND schedule_check IS NOT NULL LIMIT 1`;
  return pending.length > 0;
});

/** Only the buyer can authorize the next debit. A bank statement proves payment for one period. */
export const renewalOf = Effect.fnUntraced(function* (one: Subscription) {
  if (one.scheduleCheck !== null) {
    if (mustStopSchedule(one)) return { kind: "stopping" } as const;
    return one.scheduleReference === null
      ? ({ kind: "enrolling" } as const)
      : ({ kind: "provider" } as const);
  }
  if (isPaidUp(one)) return { kind: "paid" } as const;
  if (!one.renews || one.replacedBy !== null || one.scheduleZone !== null)
    return { kind: "off" } as const;
  if (!one.method) return byLink;
  const name = yield* providerNameFor(one.currency);
  if (name !== one.provider) return byLink;
  const terms = yield* automaticRenewals(name, one.currency);
  if (!terms || (terms.account !== null && terms.account !== one.account)) return byLink;
  if (terms.most !== null && one.price > terms.most) return byLink;

  const { attempts } = yield* Books;
  if (one.approvedBy === null || !(yield* attempts.hasCurrentApproval(one.approvedBy)))
    return { kind: "held" } as const;
  if (one.needsBuyer) return byLink;
  if (terms.account === null) return yield* terms.error;
  const amount = { currency: one.currency, minorUnits: one.price };
  if (terms.allowsCharge && !terms.allowsCharge({ amount, every: one.every, method: one.method }))
    return byLink;
  return { kind: "automatic", takesHours: terms.takesHours } as const;
});

/** For the clock. Without the keys nobody is charged, so it looks as early as for a link. */
export const knownRenewal = (one: Subscription) =>
  renewalOf(one).pipe(
    Effect.catchTag(["ProviderUnclear", "Refusal"], () => Effect.succeed(byLink)),
  );

/**
 * For people. Missing keys don't change what the buyer agreed to, so it stays automatic, and
 * `waitsForKeys` says that nothing can be charged now.
 */
export const shownRenewal = (one: Subscription) =>
  renewalOf(one).pipe(
    Effect.catchTag("ProviderUnclear", () =>
      Effect.succeed({ kind: "automatic", takesHours: 0, waitsForKeys: true } as const),
    ),
    Effect.catchTag("Refusal", () => Effect.succeed(byLink)),
  );
export const waitsForKeys = (renewal: Effect.Success<ReturnType<typeof shownRenewal>>) =>
  "waitsForKeys" in renewal;

/** How long before a charge its buyer hears of it. */
export const noticeOf = ({ every, buyerPlace }: Pick<Subscription, "every" | "buyerPlace">) =>
  noticeFor(every, rulesOf(buyerPlace?.country ?? "").noticeOfYear);

/** What happens next to a subscription. */
export const stepOf = (
  one: Subscription,
  renewal: Effect.Success<ReturnType<typeof renewalOf>>,
) => {
  if (one.scheduleCheck !== null && one.renews && one.replacedBy === null)
    return renewal.kind === "provider" && one.warns
      ? ({ at: one.paidUntil - noticeOf(one), what: "warn" } as const)
      : null;
  return nextStep({
    ...one,
    // A dispute still waits for a decision, even if consent was lost.
    renews: one.renews && (renewal.kind !== "held" || one.paused),
    takesHours: renewal.kind === "automatic" ? renewal.takesHours : null,
    notice: noticeOf(one),
    isReplaced: one.replacedBy !== null,
    isPaused: one.paused,
    startsAt: one.state === "waiting" ? one.startsAt : null,
  });
};

/** The day of the provider's own charge has come, and it isn't known here how that went. */
export const isDueAtProvider = (
  one: Pick<Subscription, "scheduleCheck" | "failedAt" | "paidUntil">,
  now: number,
) => one.scheduleCheck !== null && one.failedAt === null && now >= one.paidUntil;

/** Later than anybody decides. `null` would mean that they own it for good. */
const undecided = Date.UTC(9999, 0);

/** When it is over if nobody pays for the next period. */
export const endsUnpaid = ({
  paidUntil,
  owedSince,
}: Pick<Subscription, "paidUntil" | "owedSince">) =>
  Math.max(paidUntil, owedSince ?? 0) + graceDays * day;

type Paid = Pick<
  Subscription,
  | "startsAt"
  | "paidUntil"
  | "pausedUntil"
  | "renews"
  | "paused"
  | "times"
  | "timesPaid"
  | "owedSince"
>;

/**
 * Staff had written down money that never came, so what it paid for is closed at once. The time before
 * that is paid. Only the payment opens it again, whatever else becomes known before.
 */
const periodWhileOwed = (paidUntil: number, owedSince: number) =>
  ({
    until: new Date(paidUntil),
    closesAt: new Date(Math.max(paidUntil, owedSince)),
    closesAs: "payment_failed",
  }) satisfies Period;

/**
 * How long access lasts: what is paid, and a week more while a card that failed is tried again. While
 * staff have to decide, it stays open, and during a pause it is closed. Once the last part of a price is paid, for good.
 */
export function periodOf(one: Paid): Period {
  if (isPaidUp(one)) return { until: null };
  if (one.owedSince !== null) return periodWhileOwed(one.paidUntil, one.owedSince);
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
  { paidUntil, owedSince }: Pick<Subscription, "paidUntil" | "owedSince">,
  now: number,
): Period =>
  owedSince === null
    ? {
        until: new Date(paidUntil),
        closesAt: new Date(Math.max(paidUntil, now) + 30 * day),
        closesAs: "payment_failed",
      }
    : periodWhileOwed(paidUntil, owedSince);
/**
 * While nobody knows whether the next period is paid. It is counted from the paid day, so that looking
 * again never makes it longer.
 */
export const periodWhileUnsettled = (one: Pick<Subscription, "paidUntil" | "owedSince">) =>
  periodWhileCharging(one, one.paidUntil);
