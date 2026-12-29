import type { Document, DocumentLine } from "../contract/document.ts";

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

export type DocumentTax = Document["taxes"][number];

export const taxTotal = (taxes: readonly { readonly amount: number }[]) =>
  taxes.reduce((total, tax) => total + tax.amount, 0);

/** What the taxes of one line say on a document. All parts of one rate have the same base. */
export const documentTaxes = (
  taxes: readonly TaxEntry[],
  includesTax: boolean,
): DocumentLine["taxes"] =>
  taxes.map(({ name, ppm, of, base, amount }) => ({
    name,
    rate: ppm,
    of,
    taxable: includesTax ? base - taxTotal(taxes.filter((other) => other.of === of)) : base,
    amount,
  }));

/** Adds up taxes of the same name and rate. */
export function byRate(taxes: readonly DocumentTax[]): readonly DocumentTax[] {
  const all = new Map<string, DocumentTax>();
  for (const tax of taxes) {
    const key = `${tax.name}@${tax.rate}`;
    const { taxable = 0, amount = 0 } = all.get(key) ?? {};
    all.set(key, {
      name: tax.name,
      rate: tax.rate,
      taxable: taxable + tax.taxable,
      amount: amount + tax.amount,
    });
  }
  return [...all.values()];
}

/** A delivery can share several rates. The components of each rate share one taxable base. */
export function taxBases({ net, taxes }: DocumentLine) {
  const bases: { rate: number; net: number; taxes: DocumentLine["taxes"] }[] = [];
  let exempt = net;
  for (const [rate, parts] of Map.groupBy(taxes, (tax) => tax.of)) {
    // A stored line without the whole rate cannot distinguish separate rates from components.
    if (rate === undefined)
      return [{ rate: taxes.reduce((sum, tax) => sum + tax.rate, 0), net, taxes }];
    const taxable = parts[0]!.taxable;
    bases.push({ rate, net: taxable, taxes: parts });
    exempt -= taxable;
  }
  if (exempt > 0 || !bases.length) bases.push({ rate: 0, net: exempt, taxes: [] });
  return bases;
}
