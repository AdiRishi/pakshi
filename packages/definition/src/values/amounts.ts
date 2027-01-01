import { decimalsOf } from "./currencies.ts";
import { plainDigits } from "./written.ts";

/** The sign that stands between thousands in a language: "," in English and "." in German. */
const groupSign = (language: string) =>
  new Intl.NumberFormat(language)
    .formatToParts(1_234_567)
    .find(({ type }) => type === "group")
    ?.value.replace("٬", ",");

/** Thousands in threes, or after the first thousand in twos, as India writes "1,23,456". */
const grouped = /^-?(?:\d{1,3}([.,])\d{3}(?:\1\d{3})*|\d{1,2}(?:,\d{2})+,\d{3})$/u;

/**
 * Reads a number as people type it: "12.50", "12,5", "1 250" and "1,250.50". Without a second sign only
 * the language says whether "1,250" has a thousand in it. If that says no, or if nobody gives one, a
 * number with more decimals than there may be is refused. Arabic has signs of its own for both.
 */
export function readDecimal(text: string, decimals: number, language?: string) {
  const plain = plainDigits(text)
    .replaceAll(/[\s'’]/gu, "")
    .replaceAll("٫", ".")
    .replaceAll("٬", ",");
  const signs = plain.replaceAll(/[^.,]/gu, "");
  const last = signs.at(-1) ?? "";
  // The same sign twice, or another one before the last, stands between thousands.
  const isThousand =
    language !== undefined &&
    /^-?[1-9]\d{0,2}[.,]\d{3}$/u.test(plain) &&
    last === groupSign(language);
  const isGrouped = isThousand || signs.length > 1;
  const isAllGroups = isThousand || (signs.length > 1 && new Set(signs).size === 1);
  const at = isAllGroups || !last ? plain.length : plain.lastIndexOf(last);
  const [head, part] = [plain.slice(0, at), plain.slice(at + 1)];
  if (isGrouped && !grouped.test(head)) return undefined;
  const whole = head.replaceAll(/[.,]/gu, "");
  if (!/^-?\d+$/u.test(whole) || (last && !isAllGroups && !/^\d+$/u.test(part))) return undefined;
  if (part.length > decimals) return undefined;
  return {
    value: Number(`${whole}.${part || 0}`),
    /** In the smallest unit, such as pence. */
    units: Number(whole + part.padEnd(decimals, "0")),
  };
}

/** Intl adds direction marks in Arabic and narrow spaces inside some currency signs. */
const amountText = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[\u061C\u200E\u200F]/gu, "")
    .trim()
    .toUpperCase();

/** What people write beside an amount in this currency, the longest first: "US$" before "$". */
function marksOf(currency: string, language: string) {
  const signs = [language, "en"].flatMap((reader) =>
    (["symbol", "narrowSymbol"] as const).flatMap((currencyDisplay) =>
      new Intl.NumberFormat(reader, { style: "currency", currency, currencyDisplay })
        .formatToParts(0)
        .flatMap(({ type, value }) => (type === "currency" ? [value] : [])),
    ),
  );
  const rupees = currency === "INR" || currency === "MUR" ? ["Rs.", "Rs"] : [];
  return [...new Set([currency, ...signs, ...rupees].map(amountText))].toSorted(
    (one, other) => other.length - one.length,
  );
}

/**
 * Gives a function that reads an amount in one currency, in its smallest unit: "₹1,250", "1250 INR" and
 * "1250" for rupees. An amount with the mark of another currency is refused, because its number means
 * something else. `language` is as in `readDecimal`.
 */
export function amountReader(currency: string, language?: string) {
  const marks = marksOf(currency, language ?? "en");
  const decimals = decimalsOf(currency);
  return (written: string) => {
    const text = amountText(written);
    const before = marks.find((mark) => text.startsWith(mark)) ?? "";
    const rest = text.slice(before.length);
    const after = marks.find((mark) => rest.endsWith(mark)) ?? "";
    return readDecimal(rest.slice(0, rest.length - after.length), decimals, language)?.units;
  };
}

/**
 * A number as people read it, exactly. `Intl` rounds to three decimals by itself, so 0.0001 would read
 * as 0. With `decimals`, a computed value such as an average is rounded to them, or to three.
 */
export const numberText = (value: number, language: string, decimals = 100) =>
  value.toLocaleString(language, { maximumFractionDigits: Math.max(3, decimals) });
