import { decimalsOf } from "@repo/definition/values";

import type { Amount } from "../provider/provider.ts";

/**
 * Between Pakshi's smallest units and a provider's. They differ for ISK, for example: there is no
 * smaller coin than 1 króna, and Stripe calls that 100.
 */
export function countingIn(decimals: (currency: string) => number) {
  const factor = (currency: string) => 10 ** (decimals(currency) - decimalsOf(currency));
  return {
    theirs: ({ minorUnits, currency }: Amount) => minorUnits * factor(currency),
    /** Rounded, because a provider's dashboard can refund a part that people have no coin for. */
    ours: (units: number, currency: string): Amount => ({
      minorUnits: Math.round(units / factor(currency)),
      currency,
    }),
  };
}
