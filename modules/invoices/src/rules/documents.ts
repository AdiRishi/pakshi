import { partOf, shares } from "@repo/definition/numbers";

import type { DocumentLine } from "../contract/document.ts";
import { byRate, documentTaxes, taxBases, type TaxEntry, taxTotal } from "./taxes.ts";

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

type Component = DocumentLine["taxes"][number];
const component =
  ({ name, rate, of }: Component) =>
  (tax: Component) =>
    tax.name === name &&
    tax.rate === rate &&
    (of === undefined || tax.of === undefined || tax.of === of);

export const creditFits = (taken: DocumentLine, left: DocumentLine) =>
  taken.gross > 0 &&
  taken.gross <= left.gross &&
  taken.net <= left.net &&
  taken.quantity <= left.quantity &&
  taken.noTax === left.noTax &&
  taken.taxes.length === left.taxes.length &&
  left.taxes.every((tax) => {
    const used = taken.taxes.find(component(tax));
    return (
      used &&
      used.amount <= tax.amount &&
      used.taxable <= tax.taxable &&
      (taken.gross < left.gross || (used.amount === tax.amount && used.taxable === tax.taxable))
    );
  });

export function lessCredit(line: DocumentLine, taken: DocumentLine): DocumentLine {
  const quantity = line.quantity - taken.quantity;
  const net = line.net - taken.net;
  return {
    ...line,
    quantity,
    net,
    discount: quantity > 0 ? Math.max(0, quantity * line.unitNet - net) : 0,
    ...(line.grossDiscount !== undefined && {
      grossDiscount: line.grossDiscount - (taken.grossDiscount ?? 0),
    }),
    gross: line.gross - taken.gross,
    taxes: line.taxes.map((tax) => {
      const used = taken.taxes.find(component(tax));
      return {
        ...tax,
        taxable: tax.taxable - (used?.taxable ?? 0),
        amount: tax.amount - (used?.amount ?? 0),
      };
    }),
  };
}

export function creditPart(line: DocumentLine, gross: number): DocumentLine {
  if (gross === line.gross) return line;
  const part = (whole: number) => partOf(whole, gross, line.gross);
  const amounts = line.taxes.map(({ amount }) => part(amount));
  let net = gross - amounts.reduce((sum, amount) => sum + amount, 0);
  // Rounding each tax separately can leave a cent more than the remaining net.
  if (net > line.net || net < 0) {
    const divided = shares(gross, [line.net, ...line.taxes.map(({ amount }) => amount)]);
    net = divided[0] ?? 0;
    amounts.splice(0, amounts.length, ...divided.slice(1));
  }
  const bases = taxBases(line);
  const divided = shares(
    net,
    bases.map((base) => base.net),
  );
  const taxable = new Map(
    bases.flatMap(({ taxes }, index) => taxes.map((tax) => [tax.of, divided[index]] as const)),
  );
  const taxes = line.taxes.map((tax, index) => ({
    ...tax,
    taxable:
      tax.of === undefined && tax.taxable !== line.net
        ? part(tax.taxable)
        : (taxable.get(tax.of) ?? net),
    amount: amounts[index] ?? 0,
  }));
  return {
    ...line,
    quantity: 0,
    discount: 0,
    ...(line.grossDiscount !== undefined && { grossDiscount: 0 }),
    net,
    gross,
    taxes,
  };
}
