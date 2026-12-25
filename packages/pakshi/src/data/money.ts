import { decimalsOf } from "@repo/definition";

import { refuseText } from "./refuse-text.ts";

export type Currency =
  | "AED"
  | "AUD"
  | "BRL"
  | "CAD"
  | "CHF"
  | "EUR"
  | "GBP"
  | "HKD"
  | "INR"
  | "JPY"
  | "KES"
  | "LKR"
  | "MUR"
  | "NGN"
  | "NZD"
  | "SCR"
  | "SGD"
  | "USD"
  | "ZAR";

/** An amount with its currency. Use `text` in a text: the object itself throws there, and so do links, pictures and formatted text. Make one with `money(25, "GBP")`, or read it from a money field. */
export type Money<C extends Currency = Currency> = C extends unknown ? Amount<C> : never;
export interface Amount<C extends Currency> {
  /** In the smallest unit: 2500 is £25.00. Show `text` to people, not this. */
  readonly minor: number;
  readonly currency: C;
  /** Ready to show, in the site's own format: "£25.00" or "₹4,999". */
  readonly text: string;
}

interface MoneyFunctions {
  <const C extends Currency>(amount: number | string, currency: C): Money<C>;
  add<C extends Currency>(first: Money<C>, ...rest: Money<NoInfer<C>>[]): Money<C>;
  /** What is left, such as the rest after a deposit. It throws below zero. */
  subtract<C extends Currency>(from: Money<C>, amount: Money<NoInfer<C>>): Money<C>;
  /** Rounds half up. `money.times(price, 0.9)` takes 10% off. */
  times<C extends Currency>(amount: Money<C>, factor: number): Money<C>;
}

let language = "en";
/** A Worker holds one site, and amounts look as its first language writes them. */
export function writeMoneyIn(first: string) {
  language = first;
}

function write(minor: number, currency: Currency) {
  const decimals = decimalsOf(currency);
  return new Intl.NumberFormat(language, {
    style: "currency",
    currency,
    // India writes ₹4,999, and nobody uses paise.
    trailingZeroDisplay: currency === "INR" ? "stripIfInteger" : "auto",
  }).format(minor / 10 ** decimals);
}

/** Makes an amount from the smallest units, such as pence. */
export function fromMinor(minor: number, currency: Currency): Money {
  if (!Number.isSafeInteger(minor) || minor < 0)
    throw new RangeError(`An amount can't be ${minor < 0 ? "below zero" : "this large"}.`);
  // Worked out when it is read, because a constant can exist before the site says its language.
  const amount: Amount<Currency> = {
    minor,
    currency,
    get text() {
      return write(minor, currency);
    },
  };
  // SAFETY: One amount has one currency, and `Money` is the union of them.
  return refuseText(amount as Money, "Show an amount with its text, as in ${price.text}.");
}

function parse(amount: string, currency: Currency) {
  const decimals = decimalsOf(currency);
  const [, whole, part = ""] = /^(\d+)(?:\.(\d+))?$/u.exec(amount.trim()) ?? [];
  if (whole === undefined)
    throw new RangeError(`"${amount}" isn't an amount. Write it as in money("25.00", "GBP").`);
  if (part.length > decimals)
    throw new RangeError(`${amount} has too many decimals. ${currency} has ${decimals}.`);
  return Number(whole + part.padEnd(decimals, "0"));
}

function sameCurrency(first: Money, others: readonly Money[]) {
  const other = others.find(({ currency }) => currency !== first.currency);
  if (other) throw new TypeError(`${first.currency} and ${other.currency} can't be added up.`);
  return others;
}

const make = Object.assign(
  (amount: number | string, currency: Currency) =>
    fromMinor(parse(String(amount), currency), currency),
  {
    add: (first: Money, ...rest: Money[]) =>
      fromMinor(
        sameCurrency(first, rest).reduce((total, { minor }) => total + minor, first.minor),
        first.currency,
      ),
    subtract(from: Money, amount: Money) {
      sameCurrency(from, [amount]);
      return fromMinor(from.minor - amount.minor, from.currency);
    },
    // 145 * 0.7 is 101.49999999999999, and 15 digits bring back the 101.5 that rounds up.
    times: ({ minor, currency }: Money, factor: number) =>
      fromMinor(Math.round(Number((minor * factor).toPrecision(15))), currency),
  },
);

/**
 * `money(25, "GBP")` and `money("25.00", "GBP")` are both 25 pounds. It throws if the amount is
 * not a number, is below zero, or has more decimals than the currency.
 */
// SAFETY: What goes in has the currency that comes out, and `sameCurrency` checks the others.
export const money = make as MoneyFunctions;
