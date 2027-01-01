import { shares } from "@repo/definition/numbers";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { Document, DocumentLine } from "../contract/index.ts";
import { findStored, type Stored } from "../keeping/keep.ts";
import { creditFits, creditPart, lessCredit } from "../rules/documents.ts";
import type { Asked } from "./issue.ts";
import type { Kept } from "./kept.ts";
import { AskedText } from "./owed.ts";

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
        left.set(taken.source, lessCredit(line, taken));
    }
  }
  return [...left.values()].filter(({ gross }) => gross > 0);
}

const refused = (message: string) => new Refusal({ code: "condition", message });

type Source = Pick<Asked, "source" | "sourceId">;

type Parties = Pick<Document, "seller" | "buyer" | "currency" | "place"> & { issuer: string };
const originalParties = ({
  issuer,
  document: { seller, buyer, currency, place },
}: Kept): Parties => ({ issuer: issuer.id, seller, buyer, currency, place });

export const sellerOf = ({ seller, registration }: NonNullable<Asked["sale"]>) => ({
  ...seller,
  taxNumber: registration?.taxNumber ?? seller.taxNumber,
});

const issued = Effect.fnUntraced(function* ({ source, sourceId }: Source) {
  const { sql } = yield* Database;
  const documents = yield* findStored(sql`source = ${source} AND source_id = ${sourceId}`);
  return documents.flatMap(({ content: invoice }) =>
    invoice.document.kind === "invoice"
      ? linesLeft(invoice, documents).map((line) => ({
          invoice,
          line,
          parties: originalParties(invoice),
        }))
      : [],
  );
});

interface Balance {
  parties: Parties | string;
  invoice: Kept | undefined;
  line: DocumentLine;
}

const creditParts = Effect.fnUntraced(function* <A extends Balance>(
  available: readonly A[],
  lines: Asked["lines"] | readonly DocumentLine[],
) {
  const parts: { match: A; line: DocumentLine }[] = [];
  if ("back" in lines) {
    const eligible = available.filter(
      ({ invoice }) => !lines.invoice || invoice?.document.number === lines.invoice,
    );
    const weights = eligible.map(({ line }) => line.gross);
    if (lines.back <= 0 || lines.back > weights.reduce((sum, gross) => sum + gross, 0))
      return yield* refused("The credit note takes back more than its invoices have.");
    const amounts = shares(lines.back, weights);
    eligible.forEach((match, index) => {
      const gross = amounts[index] ?? 0;
      if (gross > 0) parts.push({ match, line: creditPart(match.line, gross) });
    });
  } else {
    for (const taken of lines) {
      const [match, another] = available.filter(
        ({ invoice, line }) =>
          line.source === taken.source &&
          (!taken.invoice || taken.invoice === invoice?.document.number),
      );
      if (another) return yield* refused("Name the invoice of each credited line.");
      if (!match || !creditFits(taken, match.line))
        return yield* refused(
          `The credit note takes back more of "${taken.title}" than its invoices have, or uses different taxes.`,
        );
      parts.push({
        match,
        line: {
          ...match.line,
          quantity: taken.quantity,
          discount: taken.discount,
          ...(taken.grossDiscount !== undefined && { grossDiscount: taken.grossDiscount }),
          net: taken.net,
          gross: taken.gross,
          taxes: taken.taxes,
        },
      });
    }
  }
  return parts;
});

const pending = rowsOf(Schema.Struct({ asked: AskedText }));

const balances = Effect.fnUntraced(function* ({ source, sourceId }: Source) {
  const { sql } = yield* Database;
  let available: Balance[] = yield* issued({ source, sourceId });
  // Issuance can wait for a number. Apply the same credits in queue order in the meantime.
  const owed = yield* pending(sql`SELECT asked FROM invoices_owed o
    WHERE asked->>'source' = ${source} AND asked->>'sourceId' = ${sourceId}
      AND NOT EXISTS (SELECT 1 FROM invoices_documents d WHERE d.once = o.once)
    ORDER BY number`);
  for (const { asked } of owed) {
    const { lines } = asked;
    if (asked.kind === "invoice") {
      if ("back" in lines) continue;
      const { issuer, currency, place, buyer, sale } = asked;
      const parties =
        sale && issuer && place
          ? { issuer, currency, place, buyer, seller: sellerOf(sale) }
          : asked.once;
      for (const line of lines)
        if (line.gross > 0) available.push({ invoice: undefined, line, parties });
    } else {
      for (const { match, line } of yield* creditParts(available, lines))
        match.line = lessCredit(match.line, line);
      available = available.filter(({ line }) => line.gross > 0);
    }
  }
  return available;
});

export const creditGroups = Effect.fn("invoices.creditGroups")(function* ({
  source,
  sourceId,
  lines,
}: Source & { readonly lines: readonly DocumentLine[] }) {
  const parts = yield* creditParts(yield* balances({ source, sourceId }), lines);
  const groups: { parties: Balance["parties"]; lines: DocumentLine[] }[] = [];
  for (const { match, line } of parts) {
    const found = groups.find((group) => Equal.equals(group.parties, match.parties));
    if (found) found.lines.push(line);
    else groups.push({ parties: match.parties, lines: [line] });
  }
  return groups.map(({ lines }) => lines);
});

export const remaining = Effect.fn("invoices.remaining")(function* (source: Source) {
  const available = yield* balances(source);
  return available.map(({ invoice, line }) =>
    invoice ? { ...line, invoice: invoice.document.number } : line,
  );
});

export function creditHeader(original: Kept, others: readonly Kept[] = []) {
  const common = <K extends keyof Document>(key: K) => {
    const value = original.document[key];
    return others.every(({ document }) => Equal.equals(document[key], value)) ? value : undefined;
  };
  return {
    original,
    calculation: common("calculation"),
    payment: common("payment"),
    taxOn: common("taxOn"),
    registration: common("registration"),
    corrects: [original, ...others].map(({ document: { number, issuedOn } }) => ({
      number,
      issuedOn,
    })),
  };
}

export const creditLine = (line: DocumentLine, { number, calculation }: Document) => ({
  ...line,
  invoice: number,
  ...(calculation !== undefined && { calculation }),
});

export const creditFor = Effect.fnUntraced(function* ({
  source,
  sourceId,
  lines,
  currency,
}: Asked) {
  const parts = yield* creditParts(yield* issued({ source, sourceId }), lines);
  const [first, ...others] = new Set(parts.map(({ match }) => match.invoice));
  if (
    !first ||
    first.document.currency !== currency ||
    others.some((invoice) => !Equal.equals(originalParties(first), originalParties(invoice)))
  )
    return yield* refused("Credit each buyer, seller, place and currency separately.");
  return {
    ...creditHeader(first, others),
    lines: parts.map(({ match, line }) => creditLine(line, match.invoice.document)),
  };
});
