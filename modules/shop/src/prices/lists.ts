import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { pricing } from "../contract/pricing.ts";
import { minorOf } from "../staff/amounts.ts";
import { marketById } from "./markets.ts";

const readLists = rowsOf(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    revision: Schema.Int,
    group_id: Schema.NullOr(Schema.String),
    starts: Schema.NullOr(Schema.Int),
    ends: Schema.NullOr(Schema.Int),
  }),
);
const readPrices = rowsOf(
  Schema.Struct({ list_id: Schema.String, variant: Schema.String, price: Schema.Int }),
);

export const lists = Effect.fnUntraced(function* ({ market }: InputOf<typeof pricing, "lists">) {
  const { sql } = yield* Database;
  const { currency } = yield* marketById(market);
  const where = sql`market = ${market} AND currency = ${currency}`;
  const rows = yield* readLists(
    sql`SELECT * FROM shop_price_lists WHERE ${where} ORDER BY name, id`,
  );
  const prices = yield* readPrices(sql`SELECT p.* FROM shop_price_lists l
    JOIN shop_list_prices p ON p.list_id = l.id WHERE ${where} ORDER BY p.variant`);
  const byList = Map.groupBy(prices, (price) => price.list_id);
  return rows.map(({ id, name, revision, group_id: group, starts: from, ends: until }) => ({
    id,
    name,
    market,
    revision,
    group,
    from,
    until,
    prices: (byList.get(id) ?? []).map(({ variant, price }) => ({
      variant,
      price: wireMoney(price, currency),
    })),
  }));
});

export const saveList = Effect.fn("pricing.saveList")(function* (
  input: InputOf<typeof pricing, "save_list">,
) {
  const { sql } = yield* Database;
  const { id, name, market, revision, group, from, until, prices } = input;
  const { currency } = yield* marketById(market);
  if (from !== null && until !== null && from >= until)
    return yield* new Refusal({ code: "invalid", message: "End the list after its start." });
  const amounts = yield* Effect.forEach(
    prices,
    Effect.fnUntraced(function* ({ variant, price }) {
      return { variant, price: yield* minorOf(price, currency) };
    }),
  );
  const data = JSON.stringify(amounts);
  const [missing] = yield* sql`SELECT 1 FROM json_each(${data}) wanted
    WHERE NOT EXISTS (SELECT 1 FROM shop_prices WHERE variant = wanted.value ->> 'variant'
      AND market = ${market} AND currency = ${currency} AND price IS NOT NULL)`;
  if (missing || new Set(prices.map(({ variant }) => variant)).size !== prices.length)
    return yield* new Refusal({
      code: "invalid",
      message: "Give each variant a regular market price and list it only once.",
    });
  const settings = { name, group_id: group, starts: from, ends: until };
  const saved =
    revision === 0
      ? yield* sql`INSERT INTO shop_price_lists ${sql.insert({ id, market, currency, ...settings, revision: 1 })}
        ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE shop_price_lists SET ${sql.update(settings)}, revision = revision + 1
        WHERE id = ${id} AND market = ${market} AND currency = ${currency} AND revision = ${revision} RETURNING id`;
  if (!saved.length)
    return yield* new Refusal({
      code: "condition",
      message: "Reload the price list before saving.",
    });
  yield* sql`DELETE FROM shop_list_prices WHERE list_id = ${id}`;
  yield* sql`INSERT INTO shop_list_prices (list_id, variant, price)
    SELECT ${id}, value ->> 'variant', value ->> 'price' FROM json_each(${data})`;
  return { ...input, revision: revision + 1 };
});
