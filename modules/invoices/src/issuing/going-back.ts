import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DocumentLine } from "../contract/index.ts";
import { findStored } from "../keeping/keep.ts";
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

/** Finds the lines of a credit note for so much money, out of what the invoices still say. */
export const linesGoingBack = Effect.fnUntraced(function* (
  { source, sourceId }: Asked,
  back: number,
) {
  const { sql } = yield* Database;
  const left = new Map<string, DocumentLine>();
  const documents = yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`);
  for (const { content } of documents)
    for (const line of content.document.lines) {
      const before = left.get(line.source);
      left.set(line.source, before ? less(before, line) : line);
    }
  const lines = [...left.values()].filter(({ gross }) => gross > 0);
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
