import type { Period } from "@repo/access";
import * as Effect from "effect/Effect";

import type { Subscription } from "../books/rows.ts";
import { chargesAlone, Providers, providerNameFor } from "../providers.ts";
import { graceDays, nextStep, type RenewalStep } from "../rules/renewals.ts";

const day = 86_400_000;

export type Step = Omit<RenewalStep, "what"> & {
  /** `start`: the older plans are over, and this one takes their place. */
  readonly what: RenewalStep["what"] | "start";
};

/**
 * Hours that a charge without the buyer takes, or `null` if they pay the next one themselves. That is
 * also so when the site moved to another provider or account, where the saved card is unknown.
 */
export const hoursToCharge = Effect.fnUntraced(function* (one: Subscription) {
  if (!one.method || one.needsBuyer) return null;
  const name = yield* providerNameFor(one.currency);
  const provider = yield* (yield* Providers).get(name);
  if (name !== one.provider || provider.account !== one.account) return null;
  const { price: minor, currency } = one;
  return chargesAlone(provider, { minor, currency })?.takesHours ?? null;
});

/** What happens next to a subscription. */
export function stepOf(one: Subscription, takesHours: number | null): Step {
  // Another plan pays for its record or its access now, and it only runs out.
  if (one.replacedBy !== null) return { at: one.paidUntil, what: "end" };
  const step = nextStep({ ...one, takesHours });
  if (one.state !== "waiting" || step.at < one.startsAt) return step;
  return { at: one.startsAt, what: "start" };
}

/** How long access lasts: what is paid, and a week more while a card that failed is tried again. */
export const periodOf = (one: Pick<Subscription, "paidUntil" | "renews">): Period => ({
  until: new Date(one.paidUntil),
  closesAt: new Date(one.renews ? one.paidUntil + graceDays * day : one.paidUntil),
  closesAs: one.renews ? "payment_failed" : "not_renewed",
});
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
