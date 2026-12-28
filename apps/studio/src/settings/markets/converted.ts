export const rounds = ["exact", "whole", "under"] as const;
export type Round = (typeof rounds)[number];

/**
 * A price in another currency, in its smallest unit, and never below what the rate gives. `under` is one
 * smallest unit below a whole amount, such as 28.99.
 */
export function converted(
  price: number,
  rate: number,
  {
    from,
    to,
    round,
  }: {
    /** How many decimals each currency has. */
    readonly from: number;
    readonly to: number;
    readonly round: Round;
  },
) {
  const unit = 10 ** to;
  // A rate such as 1.17 isn't exact in binary, and must not push 2,340 up to 2,341.
  const exact = Math.ceil(Number((price * rate * 10 ** (to - from)).toFixed(6)));
  if (round === "exact" || unit === 1 || exact === 0) return exact;
  if (round === "whole") return Math.ceil(exact / unit) * unit;
  return Math.ceil((exact + 1) / unit) * unit - 1;
}
