/**
 * What becomes of a part of the smallest unit. Each rule of the business names its own: a price times a
 * factor and a share go to the nearest one, a converted price never falls below the rate, and the
 * worth of unused time is never rounded up.
 */
export type Rounding = "half-up" | "up" | "down";

const floored = (amount: bigint, divisor: bigint) =>
  amount < 0n ? -((divisor - 1n - amount) / divisor) : amount / divisor;

/** Up and down are towards more and less, also below zero. Half goes up. */
export function divided(amount: bigint, divisor: bigint, rounding: Rounding) {
  if (rounding === "half-up") return floored(amount * 2n + divisor, divisor * 2n);
  return rounding === "up" ? -floored(-amount, divisor) : floored(amount, divisor);
}
