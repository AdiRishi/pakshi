/** Tax on a part of a line, as the seller's books have it. */
export interface TaxEntry {
  readonly name: string;
  readonly ppm: number;
  /** The whole rate that this is a part of: 50,000 for CGST at 2.5%, which SGST goes with. */
  readonly of: number;
  /** What it was worked out from, in the terms of the price: with tax or without. */
  readonly base: number;
  readonly amount: number;
}

/** The same on a document, for the tax return. */
export interface DocumentTax {
  readonly name: string;
  /** In parts per million, so 10.55% is 105,500. */
  readonly rate: number;
  /** What it was worked out from, always without tax. */
  readonly taxable: number;
  readonly amount: number;
}

export const taxTotal = (taxes: readonly { readonly amount: number }[]) =>
  taxes.reduce((total, tax) => total + tax.amount, 0);

/** What the taxes of one line say on a document. All parts of one rate have the same base. */
export const documentTaxes = (
  taxes: readonly TaxEntry[],
  includesTax: boolean,
): readonly DocumentTax[] =>
  taxes.map(({ name, ppm, of, base, amount }) => ({
    name,
    rate: ppm,
    taxable: includesTax ? base - taxTotal(taxes.filter((other) => other.of === of)) : base,
    amount,
  }));

/** Adds up taxes of the same name and rate. */
export function byRate(taxes: readonly DocumentTax[]): readonly DocumentTax[] {
  const all = new Map<string, DocumentTax>();
  for (const tax of taxes) {
    const key = `${tax.name}@${tax.rate}`;
    const { taxable = 0, amount = 0 } = all.get(key) ?? {};
    all.set(key, { ...tax, taxable: taxable + tax.taxable, amount: amount + tax.amount });
  }
  return [...all.values()];
}
