import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Availability, catalogue } from "../contract/catalogue.ts";
import type { Market } from "../contract/pricing.ts";
import { heldByOthers } from "../orders/held.ts";
import { markets } from "../prices/markets.ts";
import { advanceSales, available } from "../stock/free.ts";
import { OptionsText } from "./options.ts";

/** Whether the variant `v` has a price in one of these markets. */
export const pricedIn = Effect.fnUntraced(function* (among: readonly Market[]) {
  const { sql } = yield* Database;
  const listed = JSON.stringify(among.map(({ id, currency }) => [id, currency]));
  return sql`EXISTS (SELECT 1 FROM shop_prices p JOIN json_each(${listed}) m
    ON p.market = m.value ->> 0 AND p.currency = m.value ->> 1
    WHERE p.variant = v.id AND p.price IS NOT NULL)`;
});

/** Whether there is one of the variant `v` for another buyer. */
export const hasStock = Effect.gen(function* () {
  const { sql } = yield* Database;
  return sql`(v.stock IS NULL OR ${yield* available} > 0)`;
});

/** Whether a buyer in one of these markets can buy some variant of the product of `t`. */
export const isBuyable = Effect.fnUntraced(function* (among: readonly Market[]) {
  const { sql } = yield* Database;
  return sql`EXISTS (SELECT 1 FROM shop_variants v WHERE v.product = t.product AND v.on_sale = 1
    AND ${yield* pricedIn(among)} AND ${yield* hasStock})`;
});

const readParts = rowsOf(
  Schema.Struct({
    product: Schema.String,
    variant: Schema.String,
    options: Schema.NullOr(OptionsText),
    isPublished: Schema.BooleanFromBit,
    pricedIn: Schema.fromJsonString(Schema.Array(Schema.String)),
    item: Schema.String,
    name: Schema.NullOr(Schema.String),
    units: Schema.Int,
    isCounted: Schema.BooleanFromBit,
    free: Schema.NullOr(Schema.Int),
    promised: Schema.Int,
    held: Schema.Int,
    advance: Schema.Int,
    offered: Schema.Int,
  }),
);
type Part = Effect.Success<ReturnType<typeof readParts>>[number];

const isEnough = ({ free, units }: Part, more: number) => free === null || free + more >= units;

function stateOf(part: Part): Availability["stock"]["state"] {
  const { isCounted, promised, held, advance, offered } = part;
  if (isEnough(part, advance - held)) return "available";
  if (isEnough(part, advance)) return "held";
  // A late delivery stops the sale of everything that is still to come.
  if (isEnough(part, offered - held)) return "late";
  if (!isCounted) return "uncounted";
  return isEnough(part, promised) ? "promised" : "sold_out";
}

export const availabilityOf = Effect.fn("catalogue.availability")(function* ({
  products,
}: InputOf<typeof catalogue, "availability">) {
  const { sql } = yield* Database;
  const known = yield* markets();
  const listed = JSON.stringify(known.map(({ id, currency }) => [id, currency]));
  const rows = yield* readParts(sql`SELECT v.product, v.id AS variant, v.options,
      v.on_sale AS isPublished,
      (SELECT json_group_array(p.market ORDER BY m.key) FROM json_each(${listed}) m JOIN shop_prices p
        ON p.variant = v.id AND p.market = m.value ->> 0 AND p.currency = m.value ->> 1
        WHERE p.price IS NOT NULL) AS pricedIn,
      i.id AS item, coalesce(i.name, own.title) AS name, c.units, i.counted AS isCounted,
      i.stock AS free, i.promised, ${yield* heldByOthers("stock", "i.id", null)} AS held,
      ${yield* advanceSales} AS advance,
      (SELECT coalesce(sum(e.units), 0) FROM shop_expected e
        WHERE e.item = i.id AND e.received IS NULL AND e.sells = 1) AS offered
    FROM json_each(${JSON.stringify([...new Set(products)])}) wanted
      JOIN shop_variants v ON v.product = wanted.value
      JOIN shop_components c ON c.variant = v.id
      JOIN shop_inventory i ON i.id = c.item
      LEFT JOIN shop_variants own ON own.id = i.id
    ORDER BY wanted.key, v.place, v.id, i.id`);
  const variants = [...Map.groupBy(rows, ({ variant }) => variant).values()].flatMap((parts) => {
    const states = parts.map((part) => ({ part, state: stateOf(part) }));
    const deciding = states.find(({ state }) => state !== "available") ?? states[0];
    if (!deciding) return [];
    const { part, state } = deciding;
    const { product, variant, options, isPublished, pricedIn, item, name, units } = part;
    return {
      product,
      variant,
      options: options ?? {},
      isPublished,
      pricedIn,
      stock: { state, item, name, units },
      buyableIn: isPublished && state === "available" ? pricedIn : [],
    };
  });
  return {
    markets: known.map(({ id, name, currency, countries }) => ({ id, name, currency, countries })),
    variants,
  };
});
