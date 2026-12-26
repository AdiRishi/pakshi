import { partOf, type TaxEntry } from "@repo/invoices/rules";

/**
 * What is left of an order line: its pieces with their value and the tax in it. Pieces leave it when they
 * are cancelled or come back. The last one takes whatever is left, so all that ever left adds up to
 * exactly what the line cost.
 */
export interface Pool {
  readonly units: number;
  readonly value: number;
  readonly taxes: readonly TaxEntry[];
}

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
  const left: Pool = {
    units: pool.units - units,
    value: pool.value - gone.value,
    taxes: pool.taxes.map((tax, index) => ({
      ...tax,
      base: tax.base - (gone.taxes[index]?.base ?? 0),
      amount: tax.amount - (gone.taxes[index]?.amount ?? 0),
    })),
  };
  return { gone, left };
}
