import { countries } from "@repo/addresses/world";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { currentBuyer, guestCart } from "../cart/owner.ts";
import { Market } from "../contract/pricing.ts";
import { shopOfSite } from "../site.ts";

const readMarkets = rowsOf(
  Schema.Struct({
    ...Market.fields,
    countries: Schema.fromJsonString(Market.fields.countries),
  }),
);

export const defaultMarket = Effect.gen(function* () {
  const { currency, deliverTo } = yield* shopOfSite;
  return { id: "default", name: currency, currency, countries: deliverTo, revision: 0 };
});

export const markets = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  return [
    yield* defaultMarket,
    ...(yield* readMarkets(sql`SELECT * FROM shop_markets ORDER BY name, id`)),
  ];
});

export const marketById = Effect.fnUntraced(function* (id = "default") {
  if (id === "default") return yield* defaultMarket;
  const { sql } = yield* Database;
  const [market] = yield* readMarkets(sql`SELECT * FROM shop_markets WHERE id = ${id}`);
  if (market) return market;
  return yield* new Refusal({ code: "not_found", message: "Choose an existing market." });
});

export const marketOfCart = Effect.fnUntraced(function* (owner: string | null) {
  if (!owner) return yield* defaultMarket;
  const { sql } = yield* Database;
  const [market] = yield* readMarkets(sql`SELECT m.* FROM shop_carts c
    JOIN shop_markets m ON m.id = c.market WHERE c.owner = ${owner}`);
  return market ?? (yield* defaultMarket);
});

export const selectedMarket = Effect.gen(function* () {
  const { accountId, guest } = yield* currentBuyer;
  return yield* marketOfCart(accountId ?? guestCart(guest));
});

export const saveMarket = Effect.fn("pricing.saveMarket")(function* (input: Market) {
  yield* shopOfSite;
  const { sql } = yield* Database;
  const { id, name, currency, countries: places, revision } = input;
  if (
    id === "default" ||
    places.some((place) => !countries.includes(place)) ||
    new Set(places).size !== places.length ||
    !Intl.supportedValuesOf("currency").includes(currency)
  )
    return yield* new Refusal({
      code: "invalid",
      message: "Use a new market ID, a currency and distinct country codes.",
    });
  const row = { name, countries: JSON.stringify(places) };
  const saved =
    revision === 0
      ? yield* sql`INSERT INTO shop_markets ${sql.insert({ id, currency, ...row, revision: 1 })}
        ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE shop_markets SET ${sql.update(row)}, revision = revision + 1
        WHERE id = ${id} AND currency = ${currency} AND revision = ${revision} RETURNING id`;
  if (!saved.length)
    return yield* new Refusal({
      code: "condition",
      message: "Reload the market. Its currency cannot change.",
    });
  return { ...input, revision: revision + 1 };
});
