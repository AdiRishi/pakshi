import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import * as Effect from "effect/Effect";

import type { pricing } from "../contract/pricing.ts";
import { originalSale } from "../orders/revisions.ts";
import { costOf, itemsIn } from "../orders/rows.ts";

export const acceptedQuote = Effect.fnUntraced(function* ({
  order,
}: InputOf<typeof pricing, "quote">) {
  const quote = yield* originalSale(order);
  if (!quote) return null;
  const money = (amount: number) => wireMoney(amount, quote.currency);
  const { lines } = quote;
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
