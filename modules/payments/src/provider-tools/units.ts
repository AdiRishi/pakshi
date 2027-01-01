import { decimalsOf, decimalText, rescaled } from "@repo/definition/numbers";

import type { Amount } from "../provider/provider.ts";

/**
 * Between Pakshi's smallest units and a provider's. They differ for ISK, for example: there is no
 * smaller coin than 1 króna, and Stripe calls that 100.
 */
export function countingIn(decimals: (currency: string) => number) {
  return {
    /** A part of their unit stays one, so that they refuse it instead of charging another amount. */
    theirs: ({ minorUnits, currency }: Amount) => {
      const more = decimals(currency) - decimalsOf(currency);
      return more < 0
        ? Number(decimalText(minorUnits, -more))
        : rescaled(minorUnits, 0, more, "half-up");
    },
    /** Rounded, because a provider's dashboard can refund a part that people have no coin for. */
    ours: (units: number, currency: string): Amount => ({
      minorUnits: rescaled(units, decimals(currency), decimalsOf(currency), "half-up"),
      currency,
    }),
  };
}
