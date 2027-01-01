import { plainNumber, wholeOf } from "@repo/definition/numbers";
import { math } from "@repo/definition/numbers/site";

export const rounds = ["exact", "whole", "under"] as const;
export type Round = (typeof rounds)[number];

/**
 * A price in another currency, in its smallest unit, and never below what the rate gives. `under` is one
 * smallest unit below a whole amount, such as 28.99. `undefined` if the rate makes it too large.
 */
export function converted(
  price: readonly [units: number, currency: string],
  rate: number,
  { currency, round }: { readonly currency: string; readonly round: Round },
) {
  const result = math.moneyOf(...price).convert(currency, plainNumber(rate), "up");
  const unit = wholeOf(currency);
  if (round === "exact" || unit === 1 || result.amount.compare(0) === 0) return result.fitting;
  const one = math.moneyOf(1, currency);
  const least = round === "whole" ? result : result.plus(one);
  const whole = least.ratio(1, unit, "up").times(unit);
  return (round === "whole" ? whole : whole.minus(one)).fitting;
}
