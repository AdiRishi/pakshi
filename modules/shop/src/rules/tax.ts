import { partOf, type TaxEntry } from "@repo/invoices/rules";

/** One named part of a rate, such as VAT at 20%. */
export interface TaxPart {
  readonly name: string;
  /** Parts per million, so 8.1% is 81,000. */
  readonly ppm: number;
}

const million = 1_000_000;

/** The parts of a rate from a percentage with up to four decimals, as the site's code has it. */
export const partsOf = (tax: { readonly name: string; readonly percent: number } | null) =>
  tax ? [{ name: tax.name, ppm: Math.round(tax.percent * 10_000) }] : [];

/**
 * The tax that an amount includes. Each part is rounded by itself, so two equal parts are always equal,
 * as CGST and SGST must be. What is left after all parts is the price without tax.
 */
export function taxIn(amount: number, parts: readonly TaxPart[]): readonly TaxEntry[] {
  const of = parts.reduce((sum, { ppm }) => sum + ppm, 0);
  return parts.map(({ name, ppm }) => ({
    name,
    ppm,
    of,
    base: amount,
    amount: partOf(amount, ppm, million + of),
  }));
}
