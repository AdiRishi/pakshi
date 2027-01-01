import { divided, fitting, mustFit, type Rounding } from "./rounding.ts";

/** `whole * some / all`, rounded once. `all` is more than nothing. It throws if the result is too large. */
export const proportion = (whole: number, some: number, all: number, rounding: Rounding) =>
  mustFit(fitting(divided(BigInt(whole) * BigInt(some), BigInt(all), rounding)));

/** A part of an amount, rounded half up. All of it for all of them, so nothing is ever left over. */
export const partOf = (whole: number, some: number, all: number) =>
  some >= all ? whole : proportion(whole, some, all, "half-up");

/** Shares `whole` between weights that add up to more than nothing. The shares add up to `whole`. */
export function shares(whole: number, weights: readonly number[]) {
  const all = weights.reduce((sum, weight) => sum + weight, 0);
  let before = 0;
  return weights.map((weight) => {
    const share = partOf(whole, before + weight, all) - partOf(whole, before, all);
    before += weight;
    return share;
  });
}
