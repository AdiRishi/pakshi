import type { Json } from "../wire/wire.ts";
import { decimalsOf } from "./currency.ts";
import { decimalText, plainNumber, shortest, unitsIn } from "./decimal.ts";
import { divided, type Rounding } from "./rounding.ts";

/** Whether an amount can have so many of the smallest unit, such as pence. */
export const isMinorUnits = (value: Json | undefined): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** The digits of a number as it is written, and how many of them are decimals: 0.7 is 7 and 1. */
function digitsIn(value: number) {
  const [whole = "", part = ""] = plainNumber(value).split(".");
  return { digits: BigInt(whole + part), places: part.length };
}

const lengthOf = (digits: bigint) => String(digits < 0n ? -digits : digits).length;

/** Every decimal with no more digits than this comes back out of binary as it was. */
const exactDigits = 15;

/**
 * A count of units times a factor, rounded once. The factor counts as it is written, so 0.7 is seven
 * tenths. One with more digits comes from a division such as 20 / 120, and is a little off what it
 * stands for. Then the product keeps as many digits as are certain, so that a half stays a half. `shift` moves the point for units of another size: 2 makes pence of pounds. The result can
 * be larger than an amount may be, and isn't a number if the factor isn't.
 *
 * It has no library for decimals, because every page of a site loads this file with `money`.
 */
export function timesFactor(units: number, factor: number, rounding: Rounding, shift = 0) {
  if (!Number.isFinite(units) || !Number.isFinite(factor)) return Number.NaN;
  const [one, other] = [digitsIn(units), digitsIn(factor)];
  let product = one.digits * other.digits;
  let places = one.places + other.places - shift;
  const uncertain = lengthOf(product) - exactDigits;
  if (lengthOf(other.digits) > exactDigits && uncertain > 0 && uncertain <= places) {
    product = divided(product, 10n ** BigInt(uncertain), "half-up");
    places -= uncertain;
  }
  return Number(
    places > 0
      ? divided(product, 10n ** BigInt(places), rounding)
      : product * 10n ** BigInt(-places),
  );
}

/**
 * The number that somebody typed, in another currency: 25.00 pounds become 25 yen and not 2,500, which
 * has as many of the smallest units. `null` if the other one can't say it, such as 25.99 in yen.
 */
export function sameNumberIn(currency: string, units: number, from: string) {
  const digits = shortest(decimalText(units, decimalsOf(from)));
  return unitsIn(digits, decimalsOf(currency)) ?? null;
}

/** The same number in units of another size: 2500 pence are 25 yen. */
export const rescaled = (units: number, from: number, to: number, rounding: Rounding) =>
  from === to ? units : timesFactor(units, 1, rounding, to - from);
