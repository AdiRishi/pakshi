import { countries } from "@repo/addresses/world";
import { isCurrencyCode } from "@repo/definition/numbers";
import type { InputOf } from "@repo/module/contract";
import { Database, type ReadThing, Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { currentBuyer, guestCart } from "../cart/owner.ts";
import { Market, type pricing } from "../contract/pricing.ts";
import { shopOfSite } from "../site.ts";
import { idIn } from "../staff/thing.ts";
import { forStaff } from "../texts/staff/index.ts";

const row = { ...Market.fields, countries: Schema.fromJsonString(Market.fields.countries) };
const readMarkets = rowsOf(Schema.Struct(row));
const readAll = rowsOf(Schema.Struct({ ...row, closed: Schema.BooleanFromBit }));

const defaultMarket = Effect.gen(function* () {
  const { currency, deliverTo } = yield* shopOfSite;
  return { id: "default", name: currency, currency, countries: deliverTo, revision: 0 };
});

/** Also those that are closed to buyers, for staff. */
export const allMarkets = Effect.gen(function* () {
  const { sql } = yield* Database;
  const added = yield* readAll(sql`SELECT * FROM shop_markets ORDER BY name, id`);
  return [
    { ...(yield* defaultMarket), isOpen: true },
    ...added.map(({ closed, ...market }) => ({ ...market, isOpen: !closed })),
  ];
});

export const markets = Effect.fnUntraced(function* () {
  return (yield* allMarkets).flatMap(({ isOpen, ...market }) => (isOpen ? [market] : []));
});

export const marketById = Effect.fnUntraced(function* (id = "default") {
  if (id === "default") return yield* defaultMarket;
  const { sql } = yield* Database;
  const [market] = yield* readMarkets(sql`SELECT * FROM shop_markets WHERE id = ${id}`);
  return market ?? (yield* unknownMarket);
});

const unknownMarket = new Refusal({ code: "not_found", message: "Choose an existing market." });

/** Refuses a market that buyers can't choose. */
export const checkOpen = Effect.fnUntraced(function* (id: string) {
  if (!(yield* markets()).some((market) => market.id === id)) return yield* unknownMarket;
});

export const marketOfCart = Effect.fnUntraced(function* (owner: string | null) {
  if (!owner) return yield* defaultMarket;
  const { sql } = yield* Database;
  const [market] = yield* readMarkets(sql`SELECT m.* FROM shop_carts c
    JOIN shop_markets m ON m.id = c.market WHERE c.owner = ${owner} AND m.closed = 0`);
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
    !isCurrencyCode(currency)
  )
    return yield* staffRefusal("invalid", forStaff.said("market.invalid"));
  const settings = { name, countries: JSON.stringify(places) };
  const saved =
    revision === 0
      ? yield* sql`INSERT INTO shop_markets ${sql.insert({ id, currency, ...settings, revision: 1 })}
        ON CONFLICT DO NOTHING RETURNING id`
      : yield* sql`UPDATE shop_markets SET ${sql.update(settings)}, revision = revision + 1
        WHERE id = ${id} AND currency = ${currency} AND revision = ${revision} RETURNING id`;
  if (!saved.length) return yield* changed;
  return { ...input, revision: revision + 1 };
});

const changed = staffRefusal("condition", forStaff.said("market.changed"));

export const openMarket = Effect.fn("pricing.openMarket")(function* ({
  id,
  revision,
  isOpen,
}: InputOf<typeof pricing, "open_market">) {
  const { sql } = yield* Database;
  const saved = yield* sql`UPDATE shop_markets SET closed = ${Number(!isOpen)},
    revision = revision + 1 WHERE id = ${id} AND revision = ${revision} RETURNING id`;
  if (!saved.length) return yield* changed;
});

export const marketThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { sql } = yield* Database;
  const [market] = yield* readAll(sql`SELECT * FROM shop_markets WHERE id = ${idIn(input)}`);
  if (!market) return null;
  const { id, name, currency, countries: places, closed } = market;
  return {
    kind: "market",
    id,
    name,
    needs: "prices.edit",
    fields: {
      name: { label: forStaff.said("log.name"), value: name },
      currency: { label: forStaff.said("log.currency"), value: currency },
      countries: { label: forStaff.said("log.countries"), value: places.join(", ") },
      isOpen: { label: forStaff.said("log.isOpen"), value: !closed },
    },
  };
});
