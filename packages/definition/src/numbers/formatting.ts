import { decimalsOf } from "./currency.ts";
import { decimalText } from "./decimal.ts";

/**
 * Gives a function that writes amounts in one currency, such as "£25.00". `options` change the looks,
 * and never how many of the smallest unit make a whole one.
 */
export function moneyFormat(
  currency: string,
  locale: string,
  options: Intl.NumberFormatOptions = {},
) {
  const decimals = decimalsOf(currency);
  const format = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    // India writes ₹4,999, and nobody uses paise.
    trailingZeroDisplay: currency === "INR" ? "stripIfInteger" : "auto",
    ...options,
  });
  return (units: number) => format.format(decimalText(units, decimals));
}

/** An amount as people read it, such as "£25.00". */
export const moneyText = (units: number, currency: string, locale: string) =>
  moneyFormat(currency, locale)(units);

/**
 * A number as people read it, exactly. `Intl` rounds to three decimals by itself, so 0.0001 would read
 * as 0. With `decimals`, a computed value such as an average is rounded to them, or to three.
 */
export const numberText = (value: number, locale: string, decimals = 100) =>
  value.toLocaleString(locale, { maximumFractionDigits: Math.max(3, decimals) });

/** A number for an input, which `readDecimal` reads back in the same locale. */
export const editableNumber = (value: number, locale: string) =>
  value.toLocaleString(locale, { useGrouping: false, maximumFractionDigits: 100 });

/**
 * An amount for an input, which `readAmount` reads back in the same locale. It has no signs between
 * thousands, because whoever adds a digit would have to move them.
 */
export function editableAmount(units: number, currency: string, locale: string) {
  const decimals = decimalsOf(currency);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: false,
  })
    .formatToParts(decimalText(units, decimals))
    .flatMap(({ type, value }) => (["integer", "decimal", "fraction"].includes(type) ? value : []))
    .join("");
}
