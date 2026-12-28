import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { DocumentLine } from "../contract/index.ts";
import { findStored, type Stored } from "../keeping/keep.ts";
import { partOf, shares } from "../rules/shares.ts";
import type { Asked } from "./issue.ts";
import type { Kept } from "./kept.ts";

type Component = DocumentLine["taxes"][number];
const component =
  ({ name, rate }: Component) =>
  (tax: Component) =>
    tax.name === name && tax.rate === rate;

function less(line: DocumentLine, taken: DocumentLine): DocumentLine {
  const quantity = line.quantity - taken.quantity;
  const net = line.net - taken.net;
  return {
    ...line,
    quantity,
    net,
    discount: quantity > 0 ? Math.max(0, quantity * line.unitNet - net) : 0,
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

/** Two parcels can invoice the same order line under different registrations. */
export function linesLeft(invoice: Kept, documents: readonly Stored[]) {
  const left = new Map(invoice.document.lines.map((line) => [line.source, line]));
  for (const {
    content: { document },
  } of documents) {
    if (document.kind !== "credit_note") continue;
    for (const taken of document.lines) {
      const line = left.get(taken.source);
      if (line && taken.invoice === invoice.document.number)
        left.set(taken.source, less(line, taken));
    }
  }
  return [...left.values()].filter(({ gross }) => gross > 0);
}

function some(line: DocumentLine, gross: number): DocumentLine {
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
  const taxes = line.taxes.map((tax, index) => ({
    ...tax,
    taxable: tax.taxable === line.net ? net : part(tax.taxable),
    amount: amounts[index] ?? 0,
  }));
  return { ...line, quantity: 0, discount: 0, net, gross, taxes };
}

const refused = (message: string) => new Refusal({ code: "condition", message });

const fits = (taken: DocumentLine, left: DocumentLine) =>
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

export const creditFor = Effect.fnUntraced(function* ({
  source,
  sourceId,
  lines,
  currency,
}: Asked) {
  const { sql } = yield* Database;
  const documents = yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`);
  const available = documents.flatMap(({ content: invoice }) =>
    invoice.document.kind === "invoice"
      ? linesLeft(invoice, documents).map((line) => ({ invoice, line }))
      : [],
  );
  const parts: { invoice: Kept; line: DocumentLine }[] = [];
  if ("back" in lines) {
    const eligible = available.filter(
      ({ invoice }) => !lines.invoice || invoice.document.number === lines.invoice,
    );
    const weights = eligible.map(({ line }) => line.gross);
    if (lines.back <= 0 || lines.back > weights.reduce((sum, gross) => sum + gross, 0))
      return yield* refused("The credit note takes back more than its invoices have.");
    const amounts = shares(lines.back, weights);
    eligible.forEach(({ invoice, line }, index) => {
      const gross = amounts[index] ?? 0;
      if (gross > 0) parts.push({ invoice, line: some(line, gross) });
    });
  } else {
    for (const taken of lines) {
      const [match, another] = available.filter(
        ({ invoice, line }) =>
          line.source === taken.source &&
          (!taken.invoice || taken.invoice === invoice.document.number),
      );
      if (another) return yield* refused("Name the invoice of each credited line.");
      if (!match || !fits(taken, match.line))
        return yield* refused(
          `The credit note takes back more of "${taken.title}" than its invoices have, or uses different taxes.`,
        );
      parts.push({
        invoice: match.invoice,
        line: {
          ...match.line,
          quantity: taken.quantity,
          discount: taken.discount,
          net: taken.net,
          gross: taken.gross,
          taxes: taken.taxes,
        },
      });
    }
  }
  const originals = [...new Set(parts.map(({ invoice }) => invoice))];
  const [first] = originals;
  if (
    !first ||
    originals.some(
      ({ issuerId, document }) =>
        issuerId !== first.issuerId ||
        document.currency !== currency ||
        !Equal.equals(document.seller, first.document.seller) ||
        !Equal.equals(document.place, first.document.place) ||
        !Equal.equals(document.buyer, first.document.buyer),
    )
  )
    return yield* refused("Credit each buyer, seller, place and currency separately.");
  return {
    original: first,
    corrects: originals.map(({ document: { number, issuedOn } }) => ({ number, issuedOn })),
    lines: parts.map(({ invoice, line }) => ({ ...line, invoice: invoice.document.number })),
  };
});
