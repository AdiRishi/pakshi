import { Call, Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { OptionsText } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import type { Standing } from "../contract/stock.ts";
import { heldByOthers } from "../orders/held.ts";
import { available } from "./free.ts";

/* What there is of a variant: free ones, and those that are promised to orders and still here. */

const StandingRow = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  title: Schema.NullOr(Schema.String),
  options: Schema.NullOr(OptionsText),
  on_sale: Schema.BooleanFromBit,
  counted: Schema.BooleanFromBit,
  revision: Schema.Int,
  lowAt: Schema.NullOr(Schema.Int),
  isLow: Schema.BooleanFromBit,
  free: Schema.NullOr(Schema.Int),
  onShelf: Schema.NullOr(Schema.Int),
  promised: Schema.Int,
  held: Schema.Int,
  incoming: Schema.Int,
  available: Schema.NullOr(Schema.Int),
  sells: Schema.Int,
  sellable: Schema.NullOr(Schema.Int),
});
export type StandingRow = typeof StandingRow.Type;
const readStanding = rowsOf(StandingRow);

/** The variants `v` that fit. */
export const findStanding = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const rows =
    yield* readStanding(sql`SELECT v.product, v.id AS variant, v.title, v.options, v.on_sale, v.counted,
      (SELECT revision FROM shop_items WHERE id=v.id) AS revision, v.low_at AS lowAt, v.low_since IS NOT NULL AS isLow,
      (SELECT coalesce(sum(units), 0) FROM shop_expected WHERE variant IN (SELECT item FROM shop_components WHERE variant=v.id) AND received IS NULL) AS incoming,
      (SELECT coalesce(sum(units), 0) FROM shop_expected WHERE variant IN (SELECT item FROM shop_components WHERE variant=v.id) AND received IS NULL AND sells = 1) AS sells,
      ${yield* available(false)} AS available, ${yield* available(true)} AS sellable, v.stock AS free,
      (SELECT max((${yield* heldByOthers("stock", "c.item", null)}+c.units-1)/c.units) FROM shop_components c WHERE c.variant=v.id) AS held,
      (SELECT min((i.stock+i.promised)/c.units) FROM shop_components c JOIN shop_inventory i ON i.id=c.item WHERE c.variant=v.id) AS onShelf,
      (SELECT max((i.promised+c.units-1)/c.units) FROM shop_components c JOIN shop_inventory i ON i.id=c.item WHERE c.variant=v.id) AS promised
    FROM shop_variants v WHERE ${where}`);
  return rows.map((row) => ({
    ...row,
    promised: row.free === null || row.onShelf === null ? row.promised : row.onShelf - row.free,
  }));
});
type Found = Effect.Success<ReturnType<typeof findStanding>>[number];

/** Each of these variants that somebody has published or counted. */
export const standingOf = Effect.fnUntraced(function* (variants: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* findStanding(isOneOf(sql, "v.id", variants));
  return new Map(rows.map((row) => [row.variant, row]));
});

/** With the names that visitors see, in the first language of the site or in another one. */
export const presentStanding = Effect.fnUntraced(function* (rows: readonly Found[]) {
  const [language] = (yield* Call).release.definition.languages;
  const offered = yield* offeredBy(
    rows.map(({ product }) => product),
    language,
  );
  // As staff put them in order in each product, and then what isn't on sale.
  const places = new Map([...offered.keys()].map((variant, index) => [variant, index]));
  const present = ({ on_sale: isOnSale, counted: isCounted, ...row }: Found): Standing => {
    const {
      title = row.title ?? "",
      options = row.options ?? {},
      sku = null,
      image = null,
    } = offered.get(row.variant) ?? {};
    return { ...row, isOnSale, isCounted, title, options, sku, image };
  };
  return {
    items: rows.map(present),
    placeOf: ({ variant }: Pick<Standing, "variant">) => places.get(variant) ?? places.size,
  };
});
