import type { Json } from "../wire/wire.ts";
import { decimalsOf } from "./currency.ts";
import { decimalText, plainNumber, shortest, unitsIn } from "./decimal.ts";
import { divided, fitting, mustFit, type Rounding } from "./rounding.ts";

/** Whether an amount can have so many of the smallest unit, such as pence. */
export const isMinorUnits = (value: Json | undefined): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/** The digits of a number as it is written, and how many of them are decimals: 0.7 is 7 and 1. */
function digitsIn(value: number) {
  const [whole = "", part = ""] = plainNumber(value).split(".");
  return { digits: BigInt(whole + part), places: part.length };
}

/** Moves the point of whole digits, and rounds what is behind it. */
const atPoint = (digits: bigint, places: number, rounding: Rounding) =>
  fitting(
    places > 0 ? divided(digits, 10n ** BigInt(places), rounding) : digits * 10n ** BigInt(-places),
  );

/**
 * A count of units times a factor, rounded once. The factor counts exactly as it is written, so 0.7 is
 * seven tenths. `shift` moves the point for units of another size: 2 makes pence of pounds. `undefined`
 * if the result is too large to be counted, or if one of them is no number.
 *
 * It has no library for decimals, because every page of a site loads this file with `money`.
 */
export function timesFactor(units: number, factor: number, rounding: Rounding, shift = 0) {
  if (!Number.isFinite(units) || !Number.isFinite(factor)) return undefined;
  const [one, other] = [digitsIn(units), digitsIn(factor)];
  return atPoint(one.digits * other.digits, one.places + other.places - shift, rounding);
}

const lengthOf = (digits: bigint) => String(digits < 0n ? -digits : digits).length;

/** Every decimal with no more digits than this comes back out of binary as it was. */
const exactDigits = 15;

/**
 * For `money.times` only, where the code of a site works out the factor. One with more than 15 digits
 * comes from a division such as 20 / 120, and is a little off what it stands for. The product then
 * keeps as many digits as are certain, so that a half is still one, and goes up.
 */
export function timesComputedFactor(units: number, factor: number) {
  if (!Number.isFinite(units) || !Number.isFinite(factor)) return undefined;
  const [one, other] = [digitsIn(units), digitsIn(factor)];
  const product = one.digits * other.digits;
  const places = one.places + other.places;
  const uncertain = lengthOf(product) - exactDigits;
  return lengthOf(other.digits) > exactDigits && uncertain > 0 && uncertain <= places
    ? atPoint(divided(product, 10n ** BigInt(uncertain), "half-up"), places - uncertain, "half-up")
    : atPoint(product, places, "half-up");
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
  from === to ? units : mustFit(timesFactor(units, 1, rounding, to - from));
