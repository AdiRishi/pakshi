/*
 * Amounts are whole smallest units of one currency, such as paise or cents. A rate is in parts per
 * million, so 10.55% is 105,500. Nothing here uses a fraction, and every rounding is half up.
 */

export const MILLION = 1_000_000;

/** A rate from a percentage with up to four decimals, as in `rate(10.55)`. */
export const rate = (percent: number) => Math.round(percent * 10_000);

/** `a * b / c`, rounded half up, exact for any amounts that a shop has. */
export function mulDiv(a: number, b: number, c: number): number {
  if (a < 0 || b < 0 || c <= 0)
    throw new RangeError(`mulDiv(${a}, ${b}, ${c}) is outside of what money needs.`);
  const divisor = BigInt(c);
  return Number((BigInt(a) * BigInt(b) * 2n + divisor) / (divisor * 2n));
}

/** The part of `whole` that belongs to `some` of `all`. All of it for all of them, to the unit. */
export const partOf = (whole: number, some: number, all: number) =>
  some >= all ? whole : mulDiv(whole, some, all);

/**
 * Shares `whole` between weights. The shares add up to exactly `whole`, and no share differs from its
 * exact value by a whole unit. With no weight at all, everything goes to the first.
 */
export function shares(whole: number, weights: readonly number[]): number[] {
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  if (all === 0) return weights.map((_, index) => (index === 0 ? whole : 0));
  let before = 0;
  return weights.map((weight) => {
    const share = partOf(whole, before + weight, all) - partOf(whole, before, all);
    before += weight;
    return share;
  });
}

export const sum = (amounts: readonly number[]) =>
  amounts.reduce((total, amount) => total + amount, 0);
