/** Tax on a part of a line. `base` is that part, in the terms of the price: with tax or without. */
export interface TaxEntry {
  readonly name: string;
  readonly ppm: number;
  readonly base: number;
  readonly amount: number;
}

/**
 * Why a line has no tax. "export" leaves the country, or is worth more than the seller collects
 * for. "not_registered" stays in the country, in a region where the business collects nothing.
 */
export type WhyNoTax = "export" | "not_registered" | "reverse_charge" | "voucher" | "exempt";

export const taxTotal = (taxes: readonly TaxEntry[]) =>
  taxes.reduce((total, tax) => total + tax.amount, 0);

/** Adds up tax entries of the same name and rate. */
export function byRate(taxes: readonly TaxEntry[]): TaxEntry[] {
  const all = new Map<string, TaxEntry>();
  for (const tax of taxes) {
    const key = `${tax.name}@${tax.ppm}`;
    const before = all.get(key);
    all.set(
      key,
      before ? { ...tax, base: before.base + tax.base, amount: before.amount + tax.amount } : tax,
    );
  }
  return [...all.values()];
}
