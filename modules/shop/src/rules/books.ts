import { exact, partOf } from "@repo/definition/numbers/server";
import { type TaxEntry } from "@repo/invoices/amounts";

/**
 * Pieces of an order line with their value and the tax in it. A line has two pools: what hasn't left the
 * shop, and what has. Pieces move from one to the other with their parcel, and leave them when they are
 * cancelled or come back. The last piece of a pool takes whatever is left, so all that ever left adds up
 * to exactly what the line cost.
 */
export interface Pool {
  readonly units: number;
  readonly value: number;
  readonly taxes: readonly TaxEntry[];
}

const without = (pool: Pool, gone: Pool): Pool => ({
  units: pool.units - gone.units,
  value: exact(pool.value).minus(gone.value).units,
  taxes: pool.taxes.map((tax, index) => ({
    ...tax,
    base: exact(tax.base).minus(gone.taxes[index]?.base ?? 0).units,
    amount: exact(tax.amount).minus(gone.taxes[index]?.amount ?? 0).units,
  })),
});

/** Takes some pieces out of a pool, with their part of its value and tax. */
export function drop(pool: Pool, units: number) {
  if (units < 0 || units > pool.units)
    throw new RangeError(`A pool of ${pool.units} can't give ${units}.`);
  const part = (whole: number) => (pool.units === 0 ? 0 : partOf(whole, units, pool.units));
  const gone: Pool = {
    units,
    value: part(pool.value),
    taxes: pool.taxes.map((tax) => ({ ...tax, base: part(tax.base), amount: part(tax.amount) })),
  };
  return { gone, left: without(pool, gone) };
}

/** Puts pieces into a pool, with their value and tax. Both are of the same line, so of the same rates. */
export const add = (pool: Pool, more: Pool): Pool => ({
  units: pool.units + more.units,
  value: exact(pool.value).plus(more.value).units,
  taxes: pool.taxes.map((tax, index) => ({
    ...tax,
    base: exact(tax.base).plus(more.taxes[index]?.base ?? 0).units,
    amount: exact(tax.amount).plus(more.taxes[index]?.amount ?? 0).units,
  })),
});

/**
 * Takes the pieces of a parcel out of a pool, with what they were worth when it left. If others came back
 * in between, the last ones take whatever is left.
 */
export function take(pool: Pool, pieces: Pool) {
  if (pieces.units >= pool.units) return { gone: pool, left: without(pool, pool) };
  const gone: Pool = {
    units: pieces.units,
    value: Math.min(pieces.value, pool.value),
    taxes: pool.taxes.map((tax, index) => ({
      ...tax,
      base: Math.min(tax.base, pieces.taxes[index]?.base ?? 0),
      amount: Math.min(tax.amount, pieces.taxes[index]?.amount ?? 0),
    })),
  };
  return { gone, left: without(pool, gone) };
}
