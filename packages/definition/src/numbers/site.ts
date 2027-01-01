import BigJs, { type Big } from "big.js";

import { calculatorOn } from "./calculator.ts";
import type { Rounding } from "./rounding.ts";

/*
 * Math with amounts and rates in code that a browser or a site loads. The Runtime has the same in
 * `numbers/server`.
 */

/**
 * A constructor of our own, so that no other user of the library changes how this one rounds, and the
 * other way round. It takes no numbers, and never leaves out a digit when it writes one. It divides
 * only what comes out whole.
 */
const Decimal = /* @__PURE__ */ (() => {
  const own = BigJs();
  own.strict = true;
  own.DP = 0;
  own.RM = own.roundDown;
  return own;
})();

/** The library rounds towards and away from zero, and amounts go towards less and more. */
function rounded(value: Big, rounding: Rounding): Big {
  if (rounding === "half-up") return rounded(value.plus("0.5"), "down");
  const isAway = value.s > 0 === (rounding === "up");
  return value.round(0, isAway ? Decimal.roundUp : Decimal.roundDown);
}

/** One object and no export for each function, so that a page which counts nothing can leave all of it out. */
export const math = /* @__PURE__ */ calculatorOn<Big>({
  read: (digits) => new Decimal(digits),
  add: (one, other) => one.plus(other),
  subtract: (one, other) => one.minus(other),
  multiply: (one, other) => one.times(other),
  remainder: (amount, divisor) => amount.mod(divisor),
  divideEvenly: (amount, divisor) => amount.div(divisor),
  round: rounded,
  compare: (one, other) => one.cmp(other),
  toNumber: (value) => value.toNumber(),
});

/** Every decimal with no more digits than this comes back out of binary as it was. */
const certain = 15;

/**
 * For `money.times` only, with a factor that the code of a site worked out. One with more than 15 digits
 * comes from a division such as 20 / 120, and is a little off what it stands for. The product then
 * keeps as many digits as are certain, so that a half is still one, and goes up. Nothing can tell a
 * rounded factor from one that was meant, so everything else takes a text or a ratio.
 */
export function timesComputed(units: number, factor: number) {
  if (!Number.isFinite(factor)) return undefined;
  const of = new Decimal(String(factor));
  const product = of.times(String(units));
  const wholeDigits = product.e + 1;
  const places = Math.max(0, certain - wholeDigits);
  const kept = of.c.length > certain ? product.round(places, Decimal.roundHalfUp) : product;
  const result = rounded(kept, "half-up");
  return result.abs().gt(String(Number.MAX_SAFE_INTEGER)) ? undefined : result.toNumber() || 0;
}
