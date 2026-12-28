import { nameOfThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, type ReadThing, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { OptionsText } from "../catalogue/options.ts";
import type { pricing } from "../contract/pricing.ts";
import { minorOf } from "../staff/amounts.ts";
import { idIn, timeOf } from "../staff/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allMarkets, marketById } from "./markets.ts";

const readLists = rowsOf(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    market: Schema.String,
    currency: Schema.String,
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
  const among = market === undefined ? yield* allMarkets : [yield* marketById(market)];
  const listed = JSON.stringify(among.map(({ id, currency }) => [id, currency]));
  const where = sql`archived = 0 AND (market, currency) IN
    (SELECT value ->> 0, value ->> 1 FROM json_each(${listed}))`;
  const rows = yield* readLists(
    sql`SELECT * FROM shop_price_lists WHERE ${where} ORDER BY name, id`,
  );
  const prices = yield* readPrices(sql`SELECT p.* FROM shop_price_lists l
    JOIN shop_list_prices p ON p.list_id = l.id WHERE ${where} ORDER BY p.variant`);
  const byList = Map.groupBy(prices, (price) => price.list_id);
  return rows.map(({ currency, group_id: group, starts: from, ends: until, ...list }) => ({
    ...list,
    group,
    from,
    until,
    prices: (byList.get(list.id) ?? []).map(({ variant, price }) => ({
      variant,
      price: wireMoney(price, currency),
    })),
  }));
});

const changed = staffRefusal("condition", forStaff.said("list.changed"));

export const saveList = Effect.fn("pricing.saveList")(function* (
  input: InputOf<typeof pricing, "save_list">,
) {
  const { sql } = yield* Database;
  const { id, name, market, revision, group, from, until, prices } = input;
  const { currency } = yield* marketById(market);
  if (from !== null && until !== null && from >= until)
    return yield* staffRefusal("invalid", forStaff.said("time.backwards"), { fields: ["until"] });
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
    return yield* staffRefusal("invalid", forStaff.said("list.unpriced"));
  const settings = { name, group_id: group, starts: from, ends: until };
  const saved =
    revision === 0
      ? yield* sql`INSERT INTO shop_price_lists ${sql.insert({ id, market, currency, ...settings, revision: 1 })}
        ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE shop_price_lists SET ${sql.update(settings)}, revision = revision + 1
        WHERE id = ${id} AND market = ${market} AND currency = ${currency} AND revision = ${revision}
          AND archived = 0 RETURNING id`;
  if (!saved.length) return yield* changed;
  yield* sql`DELETE FROM shop_list_prices WHERE list_id = ${id}`;
  yield* sql`INSERT INTO shop_list_prices (list_id, variant, price)
    SELECT ${id}, value ->> 'variant', value ->> 'price' FROM json_each(${data})`;
  return { ...input, revision: revision + 1 };
});

export const archiveList = Effect.fn("pricing.archiveList")(function* ({
  id,
  revision,
}: InputOf<typeof pricing, "archive_list">) {
  const { sql } = yield* Database;
  const archived = yield* sql`UPDATE shop_price_lists SET archived = 1, revision = revision + 1
    WHERE id = ${id} AND revision = ${revision} AND archived = 0 RETURNING id`;
  if (!archived.length) return yield* changed;
});

const readNamed = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    price: Schema.Int,
    title: Schema.NullOr(Schema.String),
    options: Schema.NullOr(OptionsText),
  }),
);

export const listThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [list] = yield* readLists(
    sql`SELECT * FROM shop_price_lists WHERE id = ${idIn(input)} AND archived = 0`,
  );
  if (!list) return null;
  const prices = yield* readNamed(sql`SELECT p.variant, p.price, v.title, v.options
    FROM shop_list_prices p JOIN shop_variants v ON v.id = p.variant
    WHERE p.list_id = ${list.id} ORDER BY v.title, v.place, v.id`);
  return {
    kind: "price_list",
    id: list.id,
    name: list.name,
    needs: "prices.edit",
    fields: {
      name: { label: forStaff.said("log.name"), value: list.name },
      starts: { label: forStaff.said("log.starts"), value: timeOf(list.starts) },
      ends: { label: forStaff.said("log.ends"), value: timeOf(list.ends) },
      ...Object.fromEntries(
        prices.map(({ variant, price, title, options }) => [
          variant,
          {
            label:
              title === null
                ? forStaff.said("price.ofNew")
                : nameOfThing({ title, options: options ?? {} }),
            value: wireMoney(price, list.currency),
          },
        ]),
      ),
    },
  };
});
