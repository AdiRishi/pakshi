import { decimalsOf } from "@repo/definition";

import type { Amount } from "../provider/provider.ts";

/**
 * Between the smallest units that people use, which Pakshi counts in, and a provider's. They differ
 * for ISK, for example: people have no smaller coin than 1 króna, and Stripe calls that 100.
 */
export function countingIn(decimals: (currency: string) => number) {
  const factor = (currency: string) => 10 ** (decimals(currency) - decimalsOf(currency));
  return {
    theirs: ({ minor, currency }: Amount) => minor * factor(currency),
    /** Rounded, because a provider's dashboard can refund a part that people have no coin for. */
    ours: (units: number, currency: string): Amount => ({
      minor: Math.round(units / factor(currency)),
      currency,
    }),
  };
}
