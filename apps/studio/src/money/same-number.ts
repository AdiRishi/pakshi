import { decimalsOf } from "@repo/definition/values";

/**
 * The number that somebody typed, in another currency: 25.00 pounds become 25 yen and not 2,500, which
 * has as many of the smallest units. `null` if the other one can't say it, such as 25.99 in yen.
 */
export function sameNumberIn(currency: string, amount: number, from: string) {
  const digits = decimalsOf(currency) - decimalsOf(from);
  const units = digits < 0 ? amount / 10 ** -digits : amount * 10 ** digits;
  return Number.isInteger(units) ? units : null;
}
