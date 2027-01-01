import { type Json, wireMoney } from "../wire/wire.ts";
import { decimalsOf, wholeOf } from "./currency.ts";
import { decimalText, shortest, unitsIn } from "./decimal.ts";
import type { Exact, Operand } from "./exact.ts";
import type { Rounding } from "./rounding.ts";

/** Whether an amount can have so many of the smallest unit, such as pence. */
export const isMinorUnits = (value: Json | undefined): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * The number that somebody typed, in another currency: 25.00 pounds become 25 yen and not 2,500, which
 * has as many of the smallest units. `null` if the other one can't say it, such as 25.99 in yen.
 */
export function sameNumberIn(currency: string, units: number, from: string) {
  const digits = shortest(decimalText(units, decimalsOf(from)));
  return unitsIn(digits, decimalsOf(currency)) ?? null;
}

/**
 * An exact amount with its currency, in the smallest unit of it. Two currencies never meet in one sum:
 * the types refuse it where they know both, and it throws where only the data does. `units` is what a
 * database gets, and `wire` what a message and a page do.
 */
export class Money<Currency extends string, Decimal> {
  readonly currency: Currency;
  readonly amount: Exact<Decimal>;

  constructor(currency: Currency, amount: Exact<Decimal>) {
    this.currency = currency;
    this.amount = amount;
  }

  #with(amount: Exact<Decimal>) {
    return new Money(this.currency, amount);
  }
  #read(other: Money<Currency, Decimal>) {
    if (other.currency !== this.currency)
      throw new TypeError(`${this.currency} and ${other.currency} can't be added up.`);
    return other.amount;
  }

  plus(...others: readonly Money<NoInfer<Currency>, Decimal>[]) {
    return this.#with(this.amount.plus(...others.map((other) => this.#read(other))));
  }
  minus(...others: readonly Money<NoInfer<Currency>, Decimal>[]) {
    return this.#with(this.amount.minus(...others.map((other) => this.#read(other))));
  }
  times(factor: Operand<Decimal>) {
    return this.#with(this.amount.times(factor));
  }
  rounded(rounding: Rounding) {
    return this.#with(this.amount.rounded(rounding));
  }
  ratio(some: Operand<Decimal>, all: Operand<Decimal>, rounding: Rounding) {
    return this.#with(this.amount.ratio(some, all, rounding));
  }
  part(some: Operand<Decimal>, all: Operand<Decimal>) {
    return this.#with(this.amount.part(some, all));
  }
  /** At a rate that says how many of the other currency one of this buys. */
  convert<const To extends string>(to: To, rate: Operand<Decimal>, rounding: Rounding) {
    const amount = this.amount.times(rate).times(wholeOf(to));
    return new Money(to, amount.ratio(1, wholeOf(this.currency), rounding));
  }
  compare(other: Money<NoInfer<Currency>, Decimal>) {
    return this.amount.compare(this.#read(other));
  }
  get fitting() {
    return this.amount.fitting;
  }
  get units() {
    return this.amount.units;
  }
  get wire() {
    return wireMoney(this.units, this.currency);
  }
}
