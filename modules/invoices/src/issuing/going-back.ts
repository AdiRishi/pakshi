import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DocumentLine } from "../contract/index.ts";
import { findStored, type Stored } from "../keeping/keep.ts";
import { partOf, shares } from "../rules/shares.ts";
import type { Asked } from "./issue.ts";

/** What is left of a line after a credit note. Both have the same taxes in the same order. */
const less = (line: DocumentLine, taken: DocumentLine): DocumentLine => ({
  ...line,
  // Once some of the price is back, what follows is money too.
  quantity: 0,
  discount: 0,
  net: line.net - taken.net,
  gross: line.gross - taken.gross,
  taxes: line.taxes.map((tax, index) => ({
    ...tax,
    taxable: tax.taxable - (taken.taxes[index]?.taxable ?? 0),
    amount: tax.amount - (taken.taxes[index]?.amount ?? 0),
  })),
});

/** A part of what is left, with its part of each tax. The last part takes all that there is. */
function some(line: DocumentLine, gross: number): DocumentLine {
  const part = (whole: number) => partOf(whole, gross, line.gross);
  // The buyer keeps the thing until all of its price goes back at once.
  const isWhole = gross === line.gross;
  const amounts = line.taxes.map(({ amount }) => part(amount));
  const net = gross - amounts.reduce((sum, amount) => sum + amount, 0);
  const taxes = line.taxes.map((tax, index) => ({
    ...tax,
    // A tax on the whole line says the same amount as the line itself, also after rounding.
    taxable: tax.taxable === line.net ? net : part(tax.taxable),
    amount: amounts[index] ?? 0,
  }));
  return {
    ...line,
    quantity: isWhole ? line.quantity : 0,
    discount: isWhole ? line.discount : 0,
    net,
    gross,
    taxes,
  };
}

/** Two invoices with the same line, such as for two parcels. Both have the same taxes in the same order. */
const together = (line: DocumentLine, more: DocumentLine): DocumentLine => ({
  ...line,
  quantity: line.quantity + more.quantity,
  discount: line.discount + more.discount,
  net: line.net + more.net,
  gross: line.gross + more.gross,
  taxes: line.taxes.map((tax, index) => ({
    ...tax,
    taxable: tax.taxable + (more.taxes[index]?.taxable ?? 0),
    amount: tax.amount + (more.taxes[index]?.amount ?? 0),
  })),
});

/** What the documents about a thing still say of its lines. */
export function linesLeft(documents: readonly Stored[]) {
  const left = new Map<string, DocumentLine>();
  for (const { content } of documents)
    for (const line of content.document.lines) {
      const before = left.get(line.source);
      const goesBack = content.document.kind === "credit_note";
      // Of one that went back whole, nothing is left that the next invoice could add to.
      if (!before || (!goesBack && before.gross === 0)) left.set(line.source, line);
      else left.set(line.source, goesBack ? less(before, line) : together(before, line));
    }
  return [...left.values()].filter(({ gross }) => gross > 0);
}

/** Finds the lines of a credit note for so much money, out of what the invoices still say. */
export const linesGoingBack = Effect.fnUntraced(function* (
  { source, sourceId }: Asked,
  back: number,
) {
  const { sql } = yield* Database;
  const lines = linesLeft(yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`));
  const all = lines.reduce((sum, { gross }) => sum + gross, 0);
  if (back <= 0 || back > all)
    return yield* new Refusal({
      code: "condition",
      message: "The credit note takes back more than its invoices have.",
    });
  const parts = shares(
    back,
    lines.map(({ gross }) => gross),
  );
  return lines.flatMap((line, index) => {
    const gross = parts[index] ?? 0;
    return gross > 0 ? [some(line, gross)] : [];
  });
});
