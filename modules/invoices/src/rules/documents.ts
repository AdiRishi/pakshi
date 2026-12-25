import { byRate, taxTotal, type TaxEntry, type WhyNoTax } from "./taxes.ts";

/*
 * Invoices and credit notes. A document says what moved in the books of the lines, and nothing ever
 * changes it afterwards. A mistake is corrected by a credit note and a new invoice.
 */

/** Pieces of a line with their value and their tax, as the seller's books moved them. */
export interface Moved {
  readonly units: number;
  /** In the terms of the market's prices: with the tax, or without it. */
  readonly value: number;
  readonly taxes: readonly TaxEntry[];
}

export interface DocumentLine {
  readonly lineId: string;
  readonly title: string;
  /** What one piece cost without tax, before discounts. The law of the EU and the UK prints it. */
  readonly unitNet: number;
  /** Zero for money that goes back while the buyer keeps the thing. */
  readonly quantity: number;
  /** Without tax. */
  readonly net: number;
  readonly taxes: readonly TaxEntry[];
  /** With tax. */
  readonly gross: number;
  readonly noTax: WhyNoTax | null;
}

export interface Document {
  readonly kind: "invoice" | "credit_note";
  readonly number: string;
  readonly orderId: string;
  readonly issuedOn: string;
  /** For a credit note: the invoices that name its lines. */
  readonly corrects: readonly string[];
  readonly lines: readonly DocumentLine[];
  readonly net: number;
  readonly tax: readonly TaxEntry[];
  readonly gross: number;
}

/** What a document says about pieces that moved in the books of a line. */
export function documentLine(
  line: {
    readonly id: string;
    readonly title: string;
    readonly noTax: WhyNoTax | null;
    readonly unitNet: number;
  },
  moved: Moved,
  includesTax: boolean,
): DocumentLine {
  const tax = taxTotal(moved.taxes);
  const net = includesTax ? moved.value - tax : moved.value;
  return {
    lineId: line.id,
    title: line.title,
    unitNet: line.unitNet,
    quantity: moved.units,
    net,
    taxes: moved.taxes,
    gross: net + tax,
    noTax: line.noTax,
  };
}

export const totalsOfDocument = (lines: readonly DocumentLine[]) => ({
  net: lines.reduce((total, line) => total + line.net, 0),
  tax: byRate(lines.flatMap((line) => line.taxes)),
  gross: lines.reduce((total, line) => total + line.gross, 0),
});
