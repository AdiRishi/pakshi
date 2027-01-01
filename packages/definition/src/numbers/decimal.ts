/**
 * So many of a smallest unit as plain digits with a point, as in "12.50". Every program reads it
 * back exactly, and `Intl` writes it without going through a fraction that binary can't hold.
 */
export function decimalText(units: number, decimals: number): Intl.StringNumericLiteral {
  const sign = units < 0 ? "-" : "";
  const digits = String(Math.abs(units)).padStart(decimals + 1, "0");
  const at = digits.length - decimals;
  const text = sign + digits.slice(0, at) + (decimals > 0 ? `.${digits.slice(at)}` : "");
  // SAFETY: These are digits with at most one point.
  return text as Intl.StringNumericLiteral;
}

/** More than any number of JavaScript has, so that nobody makes the server count megabytes of digits. */
export const longest = 500;

/** Whether a text is a number as programs write it: digits with at most one point, and no exponent. */
export const isCanonical = (text: string) =>
  text.length <= longest && /^-?\d+(?:\.\d+)?$/u.test(text);

/** The digits of a number without an exponent: 1e-7 is "0.0000001". */
export function plainNumber(value: number) {
  const text = String(value);
  const [, sign, whole, part = "", exponent] = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/u.exec(text) ?? [];
  if (whole === undefined) return text;
  const digits = whole + part;
  // An exponent is never between the digits, because JavaScript only writes it for more zeros.
  const zeros = Number(exponent);
  return zeros < 0
    ? `${sign}0.${"0".repeat(-zeros - 1)}${digits}`
    : sign + digits.padEnd(zeros + 1, "0");
}

/** Without the zeros that change nothing, such as those of "007.50". */
export const shortest = (digits: string) =>
  digits
    .replace(/^(-?)0+(?=\d)/u, "$1")
    .replace(/(\.\d*?)0+$/u, "$1")
    .replace(/\.$/u, "")
    .replace(/^-0$/u, "0");

/** The number that plain digits say, or `undefined` if a number of JavaScript can only come near it. */
export function numberIn(digits: string) {
  const value = Number(digits);
  return Number.isFinite(value) && plainNumber(value) === shortest(digits) ? value || 0 : undefined;
}

/**
 * How many of the smallest unit a decimal is: 12.5 with two decimals is 1250. `undefined` if it has
 * more decimals, or if it is too large to be counted.
 */
export function unitsIn(value: number | string, decimals: number) {
  const text = typeof value === "number" ? plainNumber(value) : value;
  const [, sign, whole, part = ""] = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(text) ?? [];
  if (whole === undefined || part.length > decimals) return undefined;
  const units = Number(whole + part.padEnd(decimals, "0"));
  if (!Number.isSafeInteger(units)) return undefined;
  return sign && units ? -units : units;
}
