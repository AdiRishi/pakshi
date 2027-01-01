import { plainDigits } from "../values/written.ts";
import { decimalsOf } from "./currency.ts";
import { numberIn, unitsIn } from "./decimal.ts";

/**
 * Who wrote a number, which says what its signs mean. Nothing else may: "1,250" has a thousand in it in
 * London and a fraction in Berlin, and no delimiter or browser setting tells them apart.
 *
 * - `canonical`: a program did, with a point and nothing else. So do code, JSON and plain exports.
 * - `localized`: a person did, on a page in this locale.
 * - `control`: the browser did, if its `<input type="number">` sent it, and that is canonical in every
 *   language. Anything else is what a person wrote into an input of the site's own.
 * - `spreadsheet`: a program did, in the format of somebody's computer. With a locale, only that format
 *   counts. Without one, a number that could mean two things is ambiguous.
 */
export type Source =
  | { readonly source: "canonical" }
  | { readonly source: "localized"; readonly locale: string }
  | ControlSource
  | { readonly source: "spreadsheet"; readonly locale?: string | undefined };

interface ControlSource {
  readonly source: "control";
  readonly locale: string;
}
/** An amount never comes from a control for numbers, because that refuses "12,50" in English. */
type AmountSource = Exclude<Source, ControlSource>;

/** What stands between a whole number and its fraction. */
type DecimalMark = "." | ",";

/** Why a text is no number of this kind. */
export type Unreadable =
  | "characters"
  | "grouping"
  | "precision"
  | "range"
  | "currency"
  /** It is clear, and in another format than the spreadsheet around it. */
  | "format";

interface Undecided {
  /** Nobody wrote anything, or they aren't done yet, as with "12.". */
  readonly state: "empty" | "partial";
}
interface Ambiguous {
  readonly state: "ambiguous";
  /** With the sign before a fraction, and with the sign between thousands. */
  readonly meanings: readonly [fraction: string, thousands: string];
}
interface Invalid {
  readonly state: "invalid";
  readonly why: Unreadable;
  /** What it says, if only its size or its precision is wrong. */
  readonly digits?: string;
}
interface Valid {
  readonly state: "valid";
  /** With a point, and with as many decimals as somebody wrote. */
  readonly digits: string;
  /** What the signs in the text say about its format, if they say something. */
  readonly mark?: DecimalMark | undefined;
}

export type DecimalReading = Undecided | Ambiguous | Invalid | (Valid & { readonly value: number });
export type AmountReading = Undecided | Ambiguous | Invalid | (Valid & { readonly units: number });

const unreadable = (why: Unreadable, digits?: string): Invalid => ({
  state: "invalid",
  why,
  ...(digits !== undefined && { digits }),
});

/** More than any number has, so that nobody makes the server count megabytes of digits. */
const longest = 500;

interface Marks {
  readonly group: string | undefined;
  readonly decimal: string | undefined;
}

/** As people type it: a plain space for a narrow one, and a comma for that of Arabic. */
const plainMark = (mark: string | undefined) =>
  mark?.normalize("NFKC").replace("٬", ",").replace("٫", ".").replace("’", "'");

/** An amount can have other signs than a number, as in Austria and Switzerland. */
function marksIn(locale: string, currency?: string): Marks {
  const parts = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    ...(currency !== undefined && { style: "currency", currency }),
  }).formatToParts(1_234_567.8);
  const markOf = (type: "group" | "decimal") =>
    plainMark(parts.find((part) => part.type === type)?.value);
  return { group: markOf("group"), decimal: markOf("decimal") };
}

/** Thousands in threes, or after the first thousand in twos, as India writes "1,23,456". */
const grouped = /^[1-9]\d{0,2}(?:([.,' ])\d{3})(?:\1\d{3})*$|^[1-9]\d?(?:,\d{2})+,\d{3}$/u;

interface Policy {
  readonly marks: Marks | undefined;
  /** Whether only the signs of this format count, and not what is clear all the same. */
  readonly isStrict: boolean;
}

/** Without direction marks, which Arabic has around its signs, and with the digits that programs know. */
const inPlainSigns = (text: string) =>
  plainDigits(text)
    .replaceAll(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu, "")
    .replaceAll("’", "'")
    .replace("−", "-")
    .trim();

type Written = Undecided | Ambiguous | Invalid | Valid;

/** Finds the one fraction of a text, and checks that everything before it is a whole number. */
function readSigns(text: string, { marks, isStrict }: Policy): Written {
  const [, sign = "", body = ""] = /^(-?)(.*)$/su.exec(text) ?? [];
  if (!body) return { state: sign ? "partial" : "empty" };
  if (!/^[\d.,' ٫٬]+$/u.test(body)) return unreadable("characters");
  if (/^[.,٫]$|^[^٫]*\d[.,'٫٬]$/u.test(body)) return { state: "partial" };

  const signs = body.replaceAll(/\d/gu, "");
  const last = signs.at(-1);
  const isOnly = signs.length === 1;
  const at = last === undefined ? -1 : body.lastIndexOf(last);
  const [head, tail] = [body.slice(0, at), body.slice(at + 1)];
  const isGrouped = (whole: string) => grouped.test(whole.replaceAll("٬", ","));
  const asFraction = (mark?: DecimalMark): Written =>
    /^\d+$/u.test(tail) && (/^\d*$/u.test(head) || isGrouped(head))
      ? { state: "valid", digits: `${sign}${digitsOf(head)}.${tail}`, mark }
      : unreadable("grouping");
  const asThousands = (mark?: DecimalMark): Written =>
    isGrouped(body)
      ? { state: "valid", digits: sign + digitsOf(body), mark }
      : unreadable("grouping");

  if (last === undefined) return { state: "valid", digits: sign + digitsOf(body) };
  // Arabic has signs of its own, which never mean anything else.
  if (last === "٫") return asFraction();
  if (last === "٬" || last === "'" || last === " ") return asThousands();
  // The other one of these two stands between thousands, if there is one.
  const mark = last === "." ? "." : ",";
  const other = mark === "." ? "," : ".";
  const readsAsThousands = signs.replaceAll(mark, "") === "" && signs.length > 1;
  const means = readsAsThousands ? other : mark;
  if (isStrict && marks && !(isOnly && marks.group === mark) && means !== marks.decimal)
    return unreadable("format");
  if (readsAsThousands) return asThousands(other);
  const canBeThousands = isOnly && grouped.test(body);
  if (canBeThousands && marks?.group === mark) return asThousands();
  if (canBeThousands && marks?.decimal !== mark)
    return {
      state: "ambiguous",
      meanings: [`${sign}${head}.${tail}`, sign + head + tail],
    };
  if (isStrict && marks && mark !== marks.decimal) return unreadable("format");
  return asFraction(mark);
}
const digitsOf = (whole: string) => whole.replaceAll(/\D/gu, "").replace(/^0+(?=\d)/u, "") || "0";

function readCanonical(text: string): Written {
  const digits = text.trim();
  if (!digits) return { state: "empty" };
  return /^-?\d+(?:\.\d+)?$/u.test(digits) ? { state: "valid", digits } : unreadable("characters");
}

const isTooPrecise = (digits: string, decimals: number) =>
  (digits.split(".")[1] ?? "").length > decimals;

function readWritten(text: string, source: Source, marks: Marks | undefined): Written {
  if (text.length > longest) return unreadable("range");
  if (source.source === "canonical") return readCanonical(text);
  if (source.source === "control") {
    const sent = readCanonical(text);
    if (sent.state !== "invalid") return sent;
  }
  // Superscripts and fractions of one letter would become digits beside the others.
  if (/[\p{No}\p{Nl}]/u.test(text)) return unreadable("characters");
  return readSigns(inPlainSigns(text), { marks, isStrict: source.source === "spreadsheet" });
}

const localeIn = (source: Source) => ("locale" in source ? source.locale : undefined);

/** Gives a function that reads numbers with at most so many decimals, for many of one source. */
export function decimalReader(source: Source) {
  const locale = localeIn(source);
  const marks = locale === undefined ? undefined : marksIn(locale);
  return (text: string, decimals: number): DecimalReading => {
    const written = readWritten(text, source, marks);
    if (written.state !== "valid") return written;
    const { digits } = written;
    if (isTooPrecise(digits, decimals)) return unreadable("precision", digits);
    const value = numberIn(digits);
    return value === undefined ? unreadable("range", digits) : { ...written, value };
  };
}

/** Reads a number exactly. See `Source` for what its signs mean. */
export const readDecimal = (
  text: string,
  { decimals, ...source }: Source & { readonly decimals: number },
) => decimalReader(source)(text, decimals);

/** The sign of a currency as programs and people write it, without what only changes its looks. */
const plainSign = (text: string) =>
  text
    .normalize("NFKC")
    .replaceAll(/[\u061C\u200E\u200F]/gu, "")
    .trim()
    .toUpperCase();

/** What people write beside an amount in this currency, the longest first: "US$" before "$". */
function signsOf(currency: string, locale: string) {
  const signs = [locale, "en"].flatMap((reader) =>
    (["symbol", "narrowSymbol"] as const).flatMap((currencyDisplay) =>
      new Intl.NumberFormat(reader, { style: "currency", currency, currencyDisplay })
        .formatToParts(0)
        .flatMap(({ type, value }) => (type === "currency" ? [value] : [])),
    ),
  );
  const rupees = currency === "INR" || currency === "MUR" ? ["Rs.", "Rs"] : [];
  return [...new Set([currency, ...signs, ...rupees].map(plainSign))].toSorted(
    (one, other) => other.length - one.length,
  );
}

/**
 * Gives a function that reads amounts in one currency: "₹1,250", "1250 INR" and "1250" for rupees. An
 * amount with the sign of another currency is refused, because its number means something else. So is
 * one below zero.
 */
export function amountReader({
  currency,
  ...source
}: AmountSource & { readonly currency: string }) {
  const decimals = decimalsOf(currency);
  const locale = localeIn(source);
  // A file has one format, also where people write amounts with other signs than numbers.
  const marks =
    locale === undefined
      ? undefined
      : marksIn(locale, source.source === "spreadsheet" ? undefined : currency);
  const signs = source.source === "canonical" ? [] : signsOf(currency, locale ?? "en");
  const withoutSign = (text: string) => {
    const plain = plainSign(text);
    const before = signs.find((sign) => plain.startsWith(sign)) ?? "";
    const rest = plain.slice(before.length);
    const after = signs.find((sign) => rest.endsWith(sign)) ?? "";
    const number = rest.slice(0, rest.length - after.length);
    // A sign alone is the start of an amount.
    return { number, isBegun: Boolean(before || after) && !number.trim() };
  };
  return (text: string): AmountReading => {
    if (text.length > longest) return unreadable("range");
    if (/[\p{No}\p{Nl}]/u.test(text)) return unreadable("characters");
    const { number, isBegun } = signs.length ? withoutSign(text) : { number: text, isBegun: false };
    if (isBegun) return { state: "partial" };
    if (source.source !== "canonical" && /\p{L}|\p{Sc}/u.test(number))
      return unreadable("currency");
    const written = readWritten(number, source, marks);
    if (written.state !== "valid") return written;
    const { digits } = written;
    if (digits.startsWith("-")) return unreadable("range", digits);
    if (isTooPrecise(digits, decimals)) return unreadable("precision", digits);
    const units = unitsIn(digits, decimals);
    return units === undefined ? unreadable("range", digits) : { ...written, units };
  };
}

/** Reads an amount into its smallest unit. See `Source` for what its signs mean. */
export const readAmount = (text: string, options: AmountSource & { readonly currency: string }) =>
  amountReader(options)(text);
