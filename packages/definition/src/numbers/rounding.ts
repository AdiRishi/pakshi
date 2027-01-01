/**
 * What becomes of a part of the smallest unit. Each rule of the business names its own: a price times a
 * factor and a share go to the nearest one, a converted price never falls below the rate, and the
 * worth of unused time is never rounded up. Up and down are towards more and less, also below zero.
 * Half goes up.
 */
export type Rounding = "half-up" | "up" | "down";

/** For a result that only broken data can make too large. What somebody typed needs an answer of its own. */
export function mustFit(units: number | undefined) {
  if (units === undefined) throw new RangeError("This is too large to count exactly.");
  return units;
}
