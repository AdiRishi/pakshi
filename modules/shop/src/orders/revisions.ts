import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Revision } from "../contract/revisions.ts";
import { TaxTerms } from "../contract/taxes.ts";
import { amountOf } from "../rules/totals.ts";
import { linesOfOrder, OrderRow, SaleLine } from "./rows.ts";

export const EditedSale = Schema.Struct({
  reviewed: Schema.String,
  number: Schema.Int,
  lines: Schema.Array(Schema.toType(SaleLine)),
  calculator: TaxTerms.fields.calculator,
});
const change = Schema.fromJsonString(Schema.Union([Revision, EditedSale]));
export const writeRevision = Schema.encodeSync(change);
const readChanges = rowsOf(Schema.Struct({ change }));

export const changesOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const rows = yield* readChanges(sql`SELECT change FROM shop_order_revisions
    WHERE order_id = ${id} ORDER BY number`);
  return rows.map((row) => row.change);
});

const lines = Schema.fromJsonString(Schema.Array(Schema.toType(SaleLine)));
export const writeSaleLines = Schema.encodeSync(lines);

const readSales = rowsOf(
  Schema.Struct({
    quote_id: Schema.String,
    quoted_at: Schema.Int,
    market: OrderRow.fields.market,
    currency: OrderRow.fields.currency,
    promotion_id: Schema.NullOr(Schema.String),
    code: OrderRow.fields.code,
    promotion_discount: OrderRow.fields.promotion_discount,
    delivery_id: OrderRow.fields.delivery_id,
    issuer_id: OrderRow.fields.issuer_id,
    tax_terms: Schema.fromJsonString(TaxTerms),
    lines,
  }),
);

export const originalSale = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [sale] = yield* readSales(sql`SELECT * FROM shop_order_sales WHERE order_id = ${id}`);
  return sale ?? null;
});

export const saleFields = (sold: Revision["before"]) => ({
  variant: sold.variant,
  title: sold.title,
  options: sold.options,
  sku: sold.sku,
  list_id: sold.list,
  price: sold.price,
  amount: amountOf(sold),
  discount: sold.discount,
  value: sold.value,
  exchange_value: sold.exchangeValue,
  tax_class: sold.taxClass,
  hs_code: sold.code,
  tax_rate: sold.source,
  taxes: sold.taxes,
  no_tax: sold.noTax,
});

/** Stop at the accepted review, even if staff edited it again. */
export const calculationOf = Effect.fnUntraced(function* (order: OrderRow, calculation?: string) {
  if (order.placed_at === null) {
    if (calculation !== undefined && calculation !== order.quote_id) return null;
    return { ...order, lines: yield* linesOfOrder(order.id) };
  }
  const sale = yield* originalSale(order.id);
  if (!sale || calculation === undefined || calculation === sale.quote_id) return sale;
  let current = sale.lines;
  for (const edit of yield* changesOf(order.id)) {
    current =
      "lines" in edit
        ? edit.lines
        : current.map((original) =>
            original.id === edit.line ? { ...original, ...saleFields(edit.after) } : original,
          );
    if (edit.reviewed === calculation) {
      return {
        ...sale,
        tax_terms: {
          ...sale.tax_terms,
          calculator: "lines" in edit ? edit.calculator : edit.after.calculator,
        },
        lines: current,
      };
    }
  }
  return null;
});
