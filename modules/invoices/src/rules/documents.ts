import type { DocumentLine } from "../contract/document.ts";
import { byRate, documentTaxes, type TaxEntry, taxTotal } from "./taxes.ts";

/** Pieces of a line with their value and their tax, as the seller's books moved them. */
export interface Moved {
  readonly units: number;
  /** In the terms of the market's prices: with the tax, or without it. */
  readonly value: number;
  readonly taxes: readonly TaxEntry[];
}

/** What a document says about pieces that moved in the books of a line. */
export function documentLine(
  line: Pick<
    DocumentLine,
    "source" | "title" | "detail" | "code" | "unit" | "unitNet" | "noTax"
  > & {
    readonly isDiscounted: boolean;
  },
  moved: Moved,
  includesTax: boolean,
): DocumentLine {
  const { isDiscounted, ...said } = line;
  const tax = taxTotal(moved.taxes);
  const net = includesTax ? moved.value - tax : moved.value;
  return {
    ...said,
    quantity: moved.units,
    // Without a discount, the rest is what rounding one piece makes of all of them.
    discount: isDiscounted ? Math.max(0, line.unitNet * moved.units - net) : 0,
    net,
    taxes: documentTaxes(moved.taxes, includesTax),
    gross: net + tax,
  };
}

export const totalsOf = (lines: readonly DocumentLine[]) => ({
  net: lines.reduce((total, line) => total + line.net, 0),
  taxes: byRate(lines.flatMap((line) => line.taxes)),
  gross: lines.reduce((total, line) => total + line.gross, 0),
});

/** Whether the amounts of a line fit together. */
export const addsUp = ({ net, taxes, gross, noTax }: DocumentLine) =>
  net + taxTotal(taxes) === gross && taxes.length > 0 === (noTax === null);
