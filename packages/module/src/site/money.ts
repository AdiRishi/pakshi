import {
  decimalsOf,
  isMinorUnits,
  moneyText,
  readAmount,
  timesComputedFactor,
} from "@repo/definition/numbers";

import type { Problem } from "./advice.ts";
import { refuseText } from "./refuse-text.ts";

export type Currency =
  | "AED"
  | "AUD"
  | "BHD"
  | "BRL"
  | "CAD"
  | "CHF"
  | "EUR"
  | "GBP"
  | "HKD"
  | "INR"
  | "IQD"
  | "JOD"
  | "JPY"
  | "KES"
  | "KWD"
  | "LKR"
  | "LYD"
  | "MUR"
  | "NGN"
  | "NZD"
  | "OMR"
  | "SCR"
  | "SGD"
  | "TND"
  | "USD"
  | "ZAR";

/** An amount with its currency. Use `text` in a text: the object itself throws there, and so do links, pictures and formatted text. Make one with `money(25, "GBP")`, or read it from a money field. */
export type Money<C extends Currency = Currency> = C extends unknown ? Amount<C> : never;
export interface Amount<C extends Currency> {
  /** In the smallest unit of the currency: 2500 is £25.00, and 2500 is ¥2,500. For sums, never for people. */
  readonly minorUnits: number;
  readonly currency: C;
  /** Ready to show, in the site's own format: "£25.00" or "₹4,999". */
  readonly text: string;
  // TanStack Start checks every key for functions, but copies omit this non-enumerable guard.
  readonly [Symbol.toPrimitive]: object | undefined;
}

/**
 * Two amounts that are added must be known to be in one currency. A price that can be in rupees or
 * in pounds is neither, until somebody has looked.
 */
type OneCurrency<First, Other> = [First, Other] extends [Other, First]
  ? unknown
  : Problem<'Both amounts have to be in one currency, and one of these can be in another. Look first, as in if (price.currency === "GBP").'>;

interface MoneyFunctions {
  <const C extends Currency>(amount: number | string, currency: C): Money<C>;
  /** It throws if the amounts aren't in one currency. */
  add<C extends Currency, const Rest extends readonly Money[]>(
    first: Money<C>,
    ...rest: { readonly [K in keyof Rest]: Rest[K] & OneCurrency<Money<C>, Rest[K]> }
  ): Money<C>;
  /** What is left, such as the rest after a deposit. It throws below zero. */
  subtract<C extends Currency, const Other extends Money>(
    from: Money<C>,
    amount: Other & OneCurrency<Money<C>, Other>,
  ): Money<C>;
  /** Rounds half up. `money.times(price, 0.9)` takes 10% off. */
  times<C extends Currency>(amount: Money<C>, factor: number): Money<C>;
  /** Nothing, in this currency. */
  zero<const C extends Currency>(currency: C): Money<C>;
}

let language = "en";
/** A Worker holds one site, and amounts look as its first language writes them. */
export function writeMoneyIn(first: string) {
  language = first;
}

/** Makes an amount from the smallest units, such as pence. */
export function fromMinor(minorUnits: number, currency: Currency): Money {
  if (!isMinorUnits(minorUnits))
    throw new RangeError(`An amount can't be ${minorUnits < 0 ? "below zero" : "this large"}.`);
  // Worked out when it is read, because a constant can exist before the site says its language.
  const amount = {
    minorUnits,
    currency,
    get text() {
      return moneyText(minorUnits, currency, language);
    },
  };
  // SAFETY: The constructor checks the units and binds them to one currency.
  return refuseText(amount as Money, "Show an amount with its text, as in ${price.text}.");
}

/** A visitor can have written the amount, so the log keeps this message out. */
class AmountError extends RangeError {
  override readonly name = "AmountError";
}

function parse(amount: number | string, currency: Currency) {
  const read = readAmount(String(amount), { source: "canonical", currency });
  if (read.state === "valid") return read.units;
  if (read.state === "invalid" && read.why === "precision")
    throw new AmountError(
      `${amount} has too many decimals. ${currency} has ${decimalsOf(currency)}.`,
    );
  if (read.state === "invalid" && read.why === "range" && !read.digits?.startsWith("-"))
    throw new AmountError("An amount can't be this large.");
  throw new AmountError(`"${amount}" isn't an amount. Write it as in money("25.00", "GBP").`);
}

function sameCurrency(first: Money, others: readonly Money[]) {
  const other = others.find(({ currency }) => currency !== first.currency);
  if (other) throw new TypeError(`${first.currency} and ${other.currency} can't be added up.`);
  return others;
}

const make = /* @__PURE__ */ Object.assign(
  (amount: number | string, currency: Currency) => fromMinor(parse(amount, currency), currency),
  {
    add: (first: Money, ...rest: Money[]) =>
      fromMinor(
        sameCurrency(first, rest).reduce(
          (total, { minorUnits }) => total + minorUnits,
          first.minorUnits,
        ),
        first.currency,
      ),
    subtract(from: Money, amount: Money) {
      sameCurrency(from, [amount]);
      return fromMinor(from.minorUnits - amount.minorUnits, from.currency);
    },
    times: ({ minorUnits, currency }: Money, factor: number) =>
      // What can't be counted is as much too large, or below zero, as the factor makes it.
      fromMinor(
        timesComputedFactor(minorUnits, factor) ?? (factor < 0 ? -Infinity : Infinity),
        currency,
      ),
    zero: (currency: Currency) => fromMinor(0, currency),
  },
);

/**
 * `money(25, "GBP")` and `money("25.00", "GBP")` are both 25 pounds. It throws if the amount is
 * not a number, is below zero, or has more decimals than the currency.
 */
// SAFETY: What goes in has the currency that comes out, and `sameCurrency` checks the others.
export const money = make as MoneyFunctions;
