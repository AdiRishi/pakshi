import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Revision } from "../contract/revisions.ts";
import { linesOf } from "./rows.ts";

const change = Schema.fromJsonString(Revision);
export const writeRevision = Schema.encodeSync(change);
const readChanges = rowsOf(Schema.Struct({ change }));

export const changesOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const rows = yield* readChanges(sql`SELECT change FROM shop_order_revisions
    WHERE order_id = ${id} ORDER BY number`);
  return rows.map((row) => row.change);
});

export const originalLines = Effect.fnUntraced(function* (id: string) {
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const first = new Map<string, Revision["before"]>();
  for (const change of yield* changesOf(id))
    if (!first.has(change.line)) first.set(change.line, change.before);

  return lines.map((line) => {
    const sold = first.get(line.id);
    if (!sold) return line;
    return { ...line, ...saleFields(sold) };
  });
});

export const saleFields = (sold: Revision["before"]) => ({
  variant: sold.variant,
  title: sold.title,
  options: sold.options,
  sku: sold.sku,
  list_id: sold.list,
  price: sold.price,
  amount: sold.price * sold.quantity,
  discount: sold.discount,
  value: sold.value,
  tax_class: sold.taxClass,
  hs_code: sold.code,
  tax_rate: sold.source,
  taxes: sold.taxes,
  no_tax: sold.noTax,
});
