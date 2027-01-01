import { isCanonical } from "./decimal.ts";
import { mustFit, type Rounding } from "./rounding.ts";

/**
 * What the math needs of a library for decimals. `numbers/server` gives it the one of Effect, and
 * `numbers/site` a small one for pages. None of them may round where it isn't asked to.
 */
export interface DecimalLibrary<Decimal> {
  /** The value of plain digits with at most one point. */
  readonly read: (digits: string) => Decimal;
  readonly add: (one: Decimal, other: Decimal) => Decimal;
  readonly subtract: (one: Decimal, other: Decimal) => Decimal;
  readonly multiply: (one: Decimal, other: Decimal) => Decimal;
  /** What is left of `amount`, with its sign, after taking out whole divisors. */
  readonly remainder: (amount: Decimal, divisor: Decimal) => Decimal;
  /** Only for an amount that `divisor` divides into a whole number. */
  readonly divideEvenly: (amount: Decimal, divisor: Decimal) => Decimal;
  /** To a whole number. */
  readonly round: (value: Decimal, rounding: Rounding) => Decimal;
  readonly compare: (one: Decimal, other: Decimal) => -1 | 0 | 1;
  /** For a value that a number holds exactly. */
  readonly toNumber: (value: Decimal) => number;
}

/**
 * A whole number that JavaScript counts exactly, the plain digits of a decimal, or an earlier result. A
 * fraction is never a number, because nobody can tell what 0.16666666666666666 was before.
 */
export type Operand<Decimal> = number | string | Exact<Decimal>;

/**
 * A decimal that stays exact until somebody names a rounding. It is for rates, and for the amounts
 * inside one order or document, which says its currency once. Amounts that come from two places are
 * `Money`. No instance goes into JSON, a database or the code of a site: `units` is the way out.
 */
export class Exact<Decimal> {
  readonly #library: DecimalLibrary<Decimal>;
  readonly value: Decimal;

  constructor(library: DecimalLibrary<Decimal>, value: Decimal) {
    this.#library = library;
    this.value = value;
  }

  static of<Decimal>(library: DecimalLibrary<Decimal>, operand: Operand<Decimal>) {
    if (operand instanceof Exact) return operand;
    if (typeof operand === "number" && !Number.isSafeInteger(operand))
      throw new RangeError("Only a whole number that counts exactly can be part of a calculation.");
    const digits = String(operand);
    if (!isCanonical(digits)) throw new RangeError("This isn't a decimal in plain digits.");
    return new Exact(library, library.read(digits));
  }

  #with(value: Decimal) {
    return new Exact(this.#library, value);
  }
  #read(operand: Operand<Decimal>) {
    return Exact.of(this.#library, operand).value;
  }

  plus(...others: readonly Operand<Decimal>[]) {
    return this.#with(
      others.reduce<Decimal>((sum, one) => this.#library.add(sum, this.#read(one)), this.value),
    );
  }

  minus(...others: readonly Operand<Decimal>[]) {
    return this.#with(
      others.reduce<Decimal>(
        (left, one) => this.#library.subtract(left, this.#read(one)),
        this.value,
      ),
    );
  }

  times(factor: Operand<Decimal>) {
    return this.#with(this.#library.multiply(this.value, this.#read(factor)));
  }

  /** To a whole number. */
  rounded(rounding: Rounding) {
    return this.#with(this.#library.round(this.value, rounding));
  }

  /**
   * `some / all` of it as a whole number, rounded once. `all` is more than nothing. A twelfth never ends
   * as a decimal, so this counts how often `all` goes into the product instead of rounding a quotient first.
   */
  ratio(some: Operand<Decimal>, all: Operand<Decimal>, rounding: Rounding) {
    const product = this.times(some);
    const divisor = Exact.of(this.#library, all);
    if (divisor.compare(0) <= 0) throw new RangeError("A part has to be one of more than nothing.");
    if (rounding === "half-up") return product.times(2).plus(divisor).#timesIn(divisor.times(2));
    return rounding === "down"
      ? product.#timesIn(divisor)
      : product.times(-1).#timesIn(divisor).times(-1);
  }

  /** How often a divisor goes into it, towards less also below zero. */
  #timesIn(divisor: Exact<Decimal>) {
    const library = this.#library;
    const rest = this.#with(library.remainder(this.value, divisor.value));
    const times = this.#with(library.divideEvenly(this.minus(rest).value, divisor.value));
    return rest.compare(0) < 0 ? times.minus(1) : times;
  }

  /** A part of it, rounded half up. All of it for all of them, so that nothing is ever left over. */
  part(some: Operand<Decimal>, all: Operand<Decimal>) {
    return Exact.of(this.#library, some).compare(all) >= 0
      ? this
      : this.ratio(some, all, "half-up");
  }

  /** Shares it between weights that add up to more than nothing. The shares add up to all of it. */
  shares(weights: readonly Operand<Decimal>[]) {
    const nothing = Exact.of(this.#library, 0);
    const all = nothing.plus(...weights);
    let before = nothing;
    return weights.map((weight) => {
      const after = before.plus(weight);
      const share = this.part(after, all).minus(this.part(before, all));
      before = after;
      return share;
    });
  }

  compare(other: Operand<Decimal>) {
    return this.#library.compare(this.value, this.#read(other));
  }

  /** The whole number that it is, or `undefined` if it is past what a number counts exactly. */
  get fitting() {
    if (this.rounded("down").compare(this) !== 0)
      throw new RangeError("A part of the smallest unit needs a rounding.");
    return this.compare(Number.MIN_SAFE_INTEGER) < 0 || this.compare(Number.MAX_SAFE_INTEGER) > 0
      ? undefined
      : this.#library.toNumber(this.value) || 0;
  }

  /** The whole number that it is. It throws if that is too large to be counted. */
  get units() {
    return mustFit(this.fitting);
  }
}
