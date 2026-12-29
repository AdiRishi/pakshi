import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { pricing } from "../contract/pricing.ts";
import { originalLines } from "../orders/revisions.ts";
import { costOf, itemsIn } from "../orders/rows.ts";

const readQuote = rowsOf(
  Schema.Struct({
    quote_id: Schema.String,
    quoted_at: Schema.Int,
    market: Schema.String,
    currency: Schema.String,
    promotion_id: Schema.NullOr(Schema.String),
    code: Schema.NullOr(Schema.String),
    promotion_discount: Schema.Int,
  }),
);

export const acceptedQuote = Effect.fnUntraced(function* ({
  order,
}: InputOf<typeof pricing, "quote">) {
  const { sql } = yield* Database;
  const [quote] =
    yield* readQuote(sql`SELECT quote_id, quoted_at, market, currency, promotion_id, code, promotion_discount
    FROM shop_orders WHERE id = ${order} AND placed_at IS NOT NULL`);
  if (!quote) return null;
  const money = (amount: number) => wireMoney(amount, quote.currency);
  const lines = yield* originalLines(order);
  const { delivery, fee, total } = costOf(lines);
  return {
    id: quote.quote_id,
    acceptedAt: quote.quoted_at,
    market: quote.market,
    promotion:
      quote.promotion_id && quote.code
        ? {
            id: quote.promotion_id,
            code: quote.code,
            discount: money(quote.promotion_discount),
          }
        : null,
    lines: itemsIn(lines).map(({ variant, list_id, quantity, price, value }) => ({
      variant: variant ?? "",
      list: list_id,
      quantity,
      price: money(price),
      total: money(value),
    })),
    delivery: money(delivery.price),
    fee: money(fee?.price ?? 0),
    total: money(total),
  };
});
