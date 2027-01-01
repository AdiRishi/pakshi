import { exact, sumOf } from "@repo/definition/numbers/server";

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
  sumOf(taxes.map(({ amount }) => amount));

/** What the taxes of one line say on a document. All parts of one rate have the same base. */
export const documentTaxes = (
  taxes: readonly TaxEntry[],
  includesTax: boolean,
): DocumentLine["taxes"] =>
  taxes.map(({ name, ppm, of, base, amount }) => ({
    name,
    rate: ppm,
    of,
    taxable: includesTax
      ? exact(base).minus(...taxes.filter((other) => other.of === of).map((one) => one.amount))
          .units
      : base,
    amount,
  }));

/** Adds up taxes of the same name and rate. */
export function byRate(taxes: readonly DocumentTax[]): readonly DocumentTax[] {
  const groups = Map.groupBy(taxes, ({ name, rate }) => `${name}@${rate}`);
  return [...groups.values()].flatMap((same) =>
    same.slice(0, 1).map(({ name, rate }) => ({
      name,
      rate,
      taxable: sumOf(same.map(({ taxable }) => taxable)),
      amount: taxTotal(same),
    })),
  );
}

/** A delivery can share several rates. The components of each rate share one taxable base. */
export function taxBases({ net, taxes }: DocumentLine) {
  const bases: { rate: number; net: number; taxes: DocumentLine["taxes"] }[] = [];
  for (const [rate, parts] of Map.groupBy(taxes, (tax) => tax.of)) {
    // A stored line without the whole rate cannot distinguish separate rates from components.
    if (rate === undefined) return [{ rate: sumOf(taxes.map((tax) => tax.rate)), net, taxes }];
    const taxable = parts[0]!.taxable;
    bases.push({ rate, net: taxable, taxes: parts });
  }
  const exempt = exact(net).minus(...bases.map((base) => base.net)).units;
  if (exempt > 0 || !bases.length) bases.push({ rate: 0, net: exempt, taxes: [] });
  return bases;
}
