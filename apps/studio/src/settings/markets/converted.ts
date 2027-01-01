import { decimalsOf, timesFactor, wholeOf } from "@repo/definition/numbers";

export const rounds = ["exact", "whole", "under"] as const;
export type Round = (typeof rounds)[number];

/**
 * A price in another currency, in its smallest unit, and never below what the rate gives. `under` is one
 * smallest unit below a whole amount, such as 28.99.
 */
export function converted(
  price: readonly [units: number, currency: string],
  rate: number,
  { currency, round }: { readonly currency: string; readonly round: Round },
) {
  const [units, from] = price;
  const exact = timesFactor(units, rate, "up", decimalsOf(currency) - decimalsOf(from));
  const unit = wholeOf(currency);
  if (round === "exact" || unit === 1 || exact === 0) return exact;
  const wholeFrom = (least: number) => least + ((unit - (least % unit)) % unit);
  return round === "whole" ? wholeFrom(exact) : wholeFrom(exact + 1) - 1;
}
