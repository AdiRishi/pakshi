import type { TaxEntry } from "@repo/invoices/rules";

import { partOf, sum } from "./money.ts";

/*
 * The books of one order line.
 *
 * A line has two pools. `unbilled` holds the pieces that no invoice names yet, with their value and
 * their tax. `billed` holds the pieces that an invoice names. Every step moves pieces, value and tax
 * out of one pool: an invoice moves them from `unbilled` to `billed`, a cancellation or a return takes
 * them away. The last piece of a pool takes whatever value is left in it. So the amounts of all
 * documents of a line always add up to exactly what the line cost, whatever the order of the steps.
 */

export interface Pool {
  readonly units: number;
  /** In the terms of the market's prices: with the tax, or without it. */
  readonly value: number;
  readonly taxes: readonly TaxEntry[];
}

export interface Books {
  readonly unbilled: Pool;
  readonly billed: Pool;
}

const nothing: Pool = { units: 0, value: 0, taxes: [] };

export const booksOf = (line: Pool): Books => ({ unbilled: line, billed: nothing });

const scaled = (taxes: readonly TaxEntry[], value: number, of: number) =>
  taxes.map((tax) => ({
    ...tax,
    base: partOf(tax.base, value, of),
    amount: partOf(tax.amount, value, of),
  }));

const less = (pool: Pool, taken: Pool): Pool => ({
  units: pool.units - taken.units,
  value: pool.value - taken.value,
  taxes: pool.taxes.map((tax, index) => {
    const gone = taken.taxes[index];
    return gone ? { ...tax, base: tax.base - gone.base, amount: tax.amount - gone.amount } : tax;
  }),
});

const more = (pool: Pool, added: Pool): Pool =>
  pool.taxes.length === 0
    ? { units: pool.units + added.units, value: pool.value + added.value, taxes: added.taxes }
    : less(pool, {
        units: -added.units,
        value: -added.value,
        taxes: added.taxes.map((tax) => ({ ...tax, base: -tax.base, amount: -tax.amount })),
      });

/** Some pieces of a pool, with their part of its value and tax. */
export function piecesOf(pool: Pool, units: number): Pool {
  if (units < 0 || units > pool.units)
    throw new RangeError(`A pool of ${pool.units} can't give ${units}.`);
  const value = partOf(pool.value, units, pool.units);
  return { units, value, taxes: scaled(pool.taxes, value, pool.value) };
}

/** Some value of a pool without any piece, for money that goes back while the buyer keeps the thing. */
function valueOf(pool: Pool, value: number): Pool {
  if (value < 0 || value > pool.value)
    throw new RangeError(`A pool worth ${pool.value} can't give ${value}.`);
  return { units: 0, value, taxes: scaled(pool.taxes, value, pool.value) };
}

/** An invoice names these pieces. It returns what the invoice line says. */
export function bill(books: Books, units: number) {
  const moved = piecesOf(books.unbilled, units);
  return {
    books: {
      unbilled: less(books.unbilled, moved),
      billed: more(books.billed, moved),
    } satisfies Books,
    moved,
  };
}

/**
 * Pieces leave the order: cancelled before they were sent, or come back. Those that no invoice names
 * go first and need no document. `credited` is what a credit note has to say.
 */
export function drop(books: Books, units: number) {
  const unbilled = piecesOf(books.unbilled, Math.min(units, books.unbilled.units));
  const credited = piecesOf(books.billed, units - unbilled.units);
  return {
    books: {
      unbilled: less(books.unbilled, unbilled),
      billed: less(books.billed, credited),
    } satisfies Books,
    unbilled,
    credited,
  };
}

/** Pieces that an invoice names leave the order, as a return does. */
export function credit(books: Books, units: number) {
  const credited = piecesOf(books.billed, units);
  return { books: { ...books, billed: less(books.billed, credited) } satisfies Books, credited };
}

/** Value leaves and the pieces stay: a price reduction after the sale. Billed value goes first. */
export function allow(books: Books, amount: number) {
  const credited = valueOf(books.billed, Math.min(amount, books.billed.value));
  const unbilled = valueOf(books.unbilled, amount - credited.value);
  return {
    books: {
      unbilled: less(books.unbilled, unbilled),
      billed: less(books.billed, credited),
    } satisfies Books,
    unbilled,
    credited,
  };
}

export const taxIn = (pool: Pool) => sum(pool.taxes.map((tax) => tax.amount));

/** What the buyer pays for what is in a pool. */
export const owedFor = (pool: Pool, includesTax: boolean) =>
  pool.value + (includesTax ? 0 : taxIn(pool));

export const owed = (books: Books, includesTax: boolean) =>
  owedFor(books.unbilled, includesTax) + owedFor(books.billed, includesTax);

export const kept = (books: Books) => books.unbilled.units + books.billed.units;
