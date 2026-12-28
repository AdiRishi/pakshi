import { CurrentAccount } from "@repo/accounts";
import { groups } from "@repo/accounts/contract";
import { ask, Database, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Market } from "../contract/pricing.ts";
import { selectedMarket } from "./markets.ts";

/** What one piece costs, in the smallest unit. */
export interface Price {
  readonly price: number;
  readonly list: string | null;
  /** The price before a sale. */
  readonly was: number | null;
  /** What its maker prints on it or suggests. */
  readonly recommended: number | null;
}

export const buyerGroups = Effect.fnUntraced(function* (buyer?: string | null) {
  const account = buyer === undefined ? yield* (yield* CurrentAccount).id : buyer;
  const memberships = account ? yield* ask(groups, "of", { id: account }) : [];
  return new Set(memberships.map(({ id }) => id));
});

const readOffers = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    price: Schema.Int,
    list: Schema.String,
    groupId: Schema.NullOr(Schema.String),
  }),
);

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
  buyer?: string | null,
) {
  const { sql } = yield* Database;
  const { currency, id } = market ?? (yield* selectedMarket);
  const wanted = JSON.stringify([...new Set(variants)]);
  const rows = yield* readPrices(sql`SELECT p.variant, p.price, p.recommended
    FROM json_each(${wanted}) wanted
      JOIN shop_prices p ON p.variant = wanted.value AND p.market = ${id} AND p.currency = ${currency}
    WHERE p.price IS NOT NULL`);
  const prices = new Map(
    rows.map(({ variant, price, recommended }): readonly [string, Price] => [
      variant,
      { price, list: null, was: null, recommended },
    ]),
  );
  const now = yield* Clock.currentTimeMillis;
  const offers =
    yield* readOffers(sql`SELECT p.variant, p.price, l.id AS list, l.group_id AS groupId
    FROM json_each(${wanted}) wanted JOIN shop_list_prices p ON p.variant = wanted.value
    JOIN shop_price_lists l ON l.id = p.list_id
    WHERE l.market = ${id} AND l.currency = ${currency} AND l.archived = 0
      AND (l.starts IS NULL OR l.starts <= ${now}) AND (l.ends IS NULL OR l.ends > ${now})
    ORDER BY p.price, l.id`);
  const memberships = offers.some((offer) => offer.groupId !== null)
    ? yield* buyerGroups(buyer)
    : null;
  for (const { variant, price, list, groupId } of offers) {
    const regular = prices.get(variant);
    if (!regular || regular.list || price >= regular.price) continue;
    if (groupId !== null && !memberships?.has(groupId)) continue;
    prices.set(variant, {
      price,
      list,
      was: groupId === null ? regular.price : null,
      recommended: regular.recommended,
    });
  }
  return { currency, prices };
});
