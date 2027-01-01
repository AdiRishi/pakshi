import type { WireMoney } from "../wire/wire.ts";
import { wholeOf } from "./currency.ts";
import { isCanonical, plainNumber } from "./decimal.ts";
import { type DecimalLibrary, Exact, type Operand } from "./exact.ts";
import { Money } from "./money.ts";
import type { Rounding } from "./rounding.ts";

/** All math with amounts and rates, on one library for decimals. Every rule is here once for both. */
export function calculatorOn<Decimal>(library: DecimalLibrary<Decimal>) {
  const exact = (operand: Operand<Decimal>) => Exact.of(library, operand);
  const moneyOf = <const Currency extends string>(
    units: Operand<Decimal>,
    currency: Currency,
  ): Money<Currency, Decimal> => new Money(currency, exact(units));
  return {
    exact,
    /** So many of the smallest unit of a currency. */
    moneyOf,
    /** An amount from a message, which says its currency. */
    fromWire: ({ $money: [units, currency] }: WireMoney) => moneyOf(units, currency),
    /** What a program wrote, such as "12.50" pounds. `undefined` if it isn't a number in plain digits. */
    readMoney: <const Currency extends string>(text: string, currency: Currency) =>
      isCanonical(text) ? moneyOf(exact(text).times(wholeOf(currency)), currency) : undefined,
    /** Adds up amounts of this currency, and throws if one is in another. */
    sumOfMoney: <const Currency extends string>(
      currency: Currency,
      amounts: Iterable<Money<NoInfer<Currency>, Decimal>>,
    ) => moneyOf(0, currency).plus(...amounts),
    /** Adds up whole units of one thing. Only the result has to be one that can be counted. */
    sumOf: (units: Iterable<number>) => exact(0).plus(...units).units,
    partOf: (whole: number, some: number, all: number) => exact(whole).part(some, all).units,
    proportion: (whole: number, some: number, all: number, rounding: Rounding) =>
      exact(whole).ratio(some, all, rounding).units,
    /** The shares of each weight. They add up to `whole`. */
    shares: (whole: number, weights: readonly number[]) =>
      exact(whole)
        .shares(weights)
        .map((share) => share.units),
    /** The nearest rate that is kept, in millionths, for a percent that nobody can correct any more. */
    ppmOf: (percent: number) => exact(plainNumber(percent)).times(10_000).rounded("half-up").units,
  };
}

/** For a rule that both the Runtime and a page of Studio work out, each with its own library. */
export type Calculator<Decimal> = ReturnType<typeof calculatorOn<Decimal>>;
