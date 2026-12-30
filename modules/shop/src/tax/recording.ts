import { hour, minute } from "@repo/definition/values";
import type { TaxSale } from "@repo/definition/wire";
import { type Document, DocumentLine } from "@repo/invoices/contract";
import { call } from "@repo/module/contract";
import { Database, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Recording } from "../contract/taxes.ts";
import { calculationOf } from "../orders/revisions.ts";
import { orderById } from "../orders/rows.ts";
import { postThroughSite } from "./through-site.ts";

export const recordTaxJob = call("shop.record_tax", {
  input: { operation: Schema.String },
  output: Schema.Void,
});

const details = Schema.fromJsonString(
  Schema.Struct({
    quote: Schema.String,
    number: Schema.String,
    issuedOn: Schema.String,
    currency: Schema.String,
    lines: Schema.Array(
      Schema.Struct(
        Struct.pick(DocumentLine.fields, ["source", "quantity", "gross", "net", "taxes"]),
      ),
    ),
  }),
);
const encode = Schema.encodeSync(details);
const Origin = Schema.Struct({
  original: Schema.NullOr(Schema.String),
  provider: Schema.String,
  calculation: Schema.String,
  quote: Schema.String,
});
const readSale = rowsOf(Origin);

/** The issuer can replay this hook. Save the operation and its job in the document's transaction. */
export const queueTax = Effect.fnUntraced(function* (
  order: string,
  id: string,
  document: Document,
) {
  const { number, issuedOn, currency, lines, calculation } = document;
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const queue = Effect.fnUntraced(function* (
    { provider, calculation, original, quote }: typeof Origin.Type,
    items: Document["lines"],
  ) {
    const operation = original ? `reverse:${id}:${original}` : `record:${id}`;
    const payload = encode({ number, issuedOn, currency, quote, lines: items });
    const inserted = yield* sql`INSERT INTO shop_tax_recordings
      (operation, order_id, calculation, provider, original, details, created_at)
      VALUES (${operation}, ${order}, ${calculation}, ${provider}, ${original}, ${payload}, ${yield* Clock.currentTimeMillis})
      ON CONFLICT (operation) DO NOTHING RETURNING operation`;
    if (!inserted.length) return;
    if (original === null)
      yield* sql`INSERT INTO shop_tax_invoices (order_id, number, sale) VALUES (${order}, ${number}, ${operation})`;
    yield* yield* save(recordTaxJob, { operation }, { key: operation });
  });

  if (document.kind === "invoice") {
    const [replaced] = document.corrects;
    if (replaced) {
      // A billing correction gives the same sale a new invoice number.
      yield* sql`INSERT INTO shop_tax_invoices (order_id, number, sale)
        SELECT order_id, ${number}, sale FROM shop_tax_invoices
        WHERE order_id = ${order} AND number = ${replaced.number} ON CONFLICT DO NOTHING`;
      return;
    }
    if (!calculation) return;
    const placed = yield* orderById(order);
    if (!placed) return;
    const sale = yield* calculationOf(placed, calculation);
    const provider = sale?.tax_terms?.calculator;
    if (provider?.kind === "provider" && provider.recording)
      yield* queue(
        { provider: provider.id, calculation, original: null, quote: provider.reference },
        lines,
      );
    return;
  }

  if (document.replacedBy) return;
  for (const [invoice, items] of Map.groupBy(lines, (line) => line.invoice)) {
    if (!invoice) continue;
    const [sale] =
      yield* readSale(sql`SELECT r.operation AS original, r.provider, r.calculation, r.details ->> 'quote' AS quote
      FROM shop_tax_invoices i JOIN shop_tax_recordings r ON r.operation = i.sale
      WHERE i.order_id = ${order} AND i.number = ${invoice}`);
    if (sale) yield* queue(sale, items);
  }
});

const Pending = Schema.Struct({
  provider: Schema.String,
  original: Schema.NullOr(Schema.String),
  sale: Schema.NullOr(Schema.String),
  details,
  created_at: Schema.Int,
  retry_at: Schema.NullOr(Schema.Int),
  restored: Schema.BooleanFromBit,
});
const readPending = rowsOf(Pending);

const claim = Effect.fnUntraced(function* (operation: string) {
  const { sql } = yield* Database;
  const [row] = yield* readPending(sql`SELECT r.provider, r.original, s.reference AS sale,
      r.details, r.created_at, r.retry_at,
      EXISTS (SELECT 1 FROM pakshi_restores WHERE restored_at >= r.created_at) AS restored
    FROM shop_tax_recordings r LEFT JOIN shop_tax_recordings s ON s.operation = r.original
    WHERE r.operation = ${operation} AND r.reference IS NULL`);
  if (!row) return null;
  const now = yield* Clock.currentTimeMillis;
  const at = new Date(now + Math.min(hour, Math.max(minute, now - row.created_at)));
  if (row.retry_at !== null && row.retry_at > now) return { row: null, at: new Date(row.retry_at) };
  if (row.original && !row.sale) return { row: null, at };
  yield* sql`UPDATE shop_tax_recordings SET retry_at = ${at.getTime()} WHERE operation = ${operation}`;
  return { row, at };
}, transaction);

const submit = Effect.fnUntraced(function* (
  { provider, sale, retry_at, restored, details }: typeof Pending.Type,
  operation: string,
) {
  // A restored copy can predate the first attempt even though the provider accepted it.
  if (retry_at !== null || restored) {
    const known = yield* postThroughSite(provider, { action: "lookup", input: { operation } });
    if (!known || !("absent" in known)) return known;
  }
  const input: TaxSale = { operation, ...details };
  return yield* postThroughSite(
    provider,
    sale ? { action: "reverse", input: { ...input, sale } } : { action: "record", input },
  );
});

export const recordTax = Effect.fn("shop.recordTax")(function* ({
  operation,
}: typeof recordTaxJob.payloadSchema.Type) {
  const claimed = yield* claim(operation);
  if (!claimed) return;
  const { row, at } = claimed;
  const result = row && (yield* submit(row, operation));
  if (result && "reference" in result) {
    const { sql } = yield* Database;
    yield* sql`UPDATE shop_tax_recordings SET reference = ${result.reference}
      WHERE operation = ${operation} AND reference IS NULL`;
    return;
  }
  const { save } = yield* Jobs;
  yield* yield* save(recordTaxJob, { operation }, { key: operation, at });
});

const readRecordings = rowsOf(Recording);
export const recordingsFor = Effect.fnUntraced(function* (order: string, calculation: string) {
  const { sql } = yield* Database;
  return yield* readRecordings(sql`SELECT operation, details ->> 'number' AS number, original, reference
    FROM shop_tax_recordings WHERE order_id = ${order} AND calculation = ${calculation} ORDER BY rowid`);
});
