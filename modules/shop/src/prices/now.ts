import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Market } from "../contract/pricing.ts";
import { selectedMarket } from "./markets.ts";

/** What one piece costs, in the smallest unit. */
export interface Price {
  readonly price: number;
  /** The price before a sale. */
  readonly was: number | null;
  /** What its maker prints on it or suggests. */
  readonly recommended: number | null;
}

const readPrices = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    price: Schema.Int,
    recommended: Schema.NullOr(Schema.Int),
  }),
);

/**
 * What these variants cost now, by their ID. Every price that a buyer sees or pays comes from here: in a
 * list of products, in the cart and at the checkout. One without a price can't be bought.
 */
export const pricesNow = Effect.fnUntraced(function* (
  variants: readonly string[],
  market?: Market,
) {
  const { sql } = yield* Database;
  const { currency, id } = market ?? (yield* selectedMarket);
  const rows = yield* readPrices(sql`SELECT p.variant, p.price, p.recommended
    FROM json_each(${JSON.stringify([...new Set(variants)])}) wanted
      JOIN shop_prices p ON p.variant = wanted.value AND p.market = ${id} AND p.currency = ${currency}
    WHERE p.price IS NOT NULL`);
  const prices = new Map(
    rows.map(({ variant, price, recommended }): readonly [string, Price] => [
      variant,
      { price, was: null, recommended },
    ]),
  );
  return { currency, prices };
});
