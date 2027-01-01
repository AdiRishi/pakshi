import type { InputOf } from "@repo/module/contract";
import { Database, isOneOf, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { offeredBy } from "../catalogue/product.ts";
import type { orders } from "../contract/orders.ts";
import { checkOpen, marketById } from "../prices/markets.ts";
import { allot } from "../stock/allot.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { CartNow } from "./read.ts";

export type Selection = Pick<
  InputOf<typeof orders, "save_draft">,
  "items" | "code" | "accountId" | "market" | "deposit"
> & { readonly order: string };

const products = rowsOf(Schema.Struct({ product: Schema.String }));

export const productsOf = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  return yield* products(
    sql`SELECT DISTINCT product FROM shop_variants WHERE ${isOneOf(sql, "id", ids)}`,
  );
});

/** The buyer's own cart stays untouched. A staff selection must be available in full. */
export const readSelection = Effect.fnUntraced(function* (
  { items, code, market: id, order, accountId }: Selection,
  language: string,
) {
  yield* checkOpen(id);
  const market = yield* marketById(id);
  const ids = items.map(({ variant }) => variant);
  const rows = yield* productsOf(ids);
  const offers = yield* offeredBy(
    rows.map(({ product }) => product),
    language,
    market,
    accountId,
  );
  const quantities = yield* allot(items, order);
  const lines = [];
  for (const [index, item] of items.entries()) {
    const offered = offers.get(item.variant);
    const stock = quantities[index];
    if (!offered || !stock || stock.given !== item.quantity)
      return yield* staffRefusal("condition", forStaff.said("draft.stock"), { fields: ["items"] });
    lines.push({
      ...item,
      ...stock,
      id: String(index),
      note: item.note?.trim() ?? "",
      offered,
      title: offered.title,
      options: offered.options,
      seenPrice: offered.price,
      seenCurrency: market.currency,
    });
  }
  return { order, code, market, currency: market.currency, lines } satisfies CartNow;
});
