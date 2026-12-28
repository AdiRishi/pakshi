import { Call, Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { OptionsText } from "../catalogue/options.ts";
import { offeredBy } from "../catalogue/product.ts";
import type { Standing } from "../contract/stock.ts";
import { heldByOthers } from "../orders/held.ts";
import { advanceSales } from "./free.ts";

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
  units: Schema.Int,
  item: Schema.String,
  promised: Schema.Int,
  held: Schema.Int,
  incoming: Schema.Int,
  advance: Schema.Int,
  sells: Schema.Int,
});
type Component = typeof StandingRow.Type;
const readStanding = rowsOf(StandingRow);

/** A kit is limited by its scarcest component. Count complete kits before and after each change. */
function totals(parts: readonly Component[]) {
  const first = parts[0]!;
  const { product, variant, title, options, on_sale, counted, revision, lowAt, isLow } = first;
  const whole = (quantity: (part: Component, stock: number) => number) => {
    let kits = Infinity;
    for (const part of parts) {
      if (part.free === null) continue;
      kits = Math.min(kits, Math.floor(quantity(part, part.free) / part.units));
    }
    return kits === Infinity ? null : kits;
  };
  const free = whole((_, stock) => stock);
  const onShelf = whole((part, stock) => stock + part.promised);
  const available = whole((part, stock) => Math.max(0, stock + part.advance));
  const sellable = whole((part, stock) => Math.max(0, stock + part.advance - part.held));
  const incoming = whole((part, stock) => stock + part.incoming);
  const sells = whole((part, stock) => stock + part.sells);
  return {
    product,
    variant,
    components: parts.map(({ item, units }) => ({ item, units })),
    title,
    options,
    on_sale,
    counted,
    revision,
    lowAt,
    isLow,
    free,
    onShelf,
    available,
    sellable,
    promised: free === null || onShelf === null ? first.promised : onShelf - free,
    held: parts.length === 1 && first.units === 1 ? first.held : (available ?? 0) - (sellable ?? 0),
    incoming: (incoming ?? 0) - (free ?? 0),
    sells: (sells ?? 0) - (free ?? 0),
  };
}

export const findStanding = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const rows =
    yield* readStanding(sql`SELECT v.product,v.id AS variant,v.title,v.options,v.on_sale,v.counted,
    (SELECT revision FROM shop_items WHERE id=v.id) AS revision,
    v.low_at AS lowAt,v.low_since IS NOT NULL AS isLow,
    c.item,c.units,i.stock AS free,i.promised,${yield* advanceSales} AS advance,
    ${yield* heldByOthers("stock", "i.id", null)} AS held,
    (SELECT coalesce(sum(e.units),0) FROM shop_expected e WHERE e.item=i.id AND e.received IS NULL) AS incoming,
    (SELECT coalesce(sum(e.units),0) FROM shop_expected e WHERE e.item=i.id AND e.received IS NULL AND e.sells=1) AS sells
    FROM shop_variants v JOIN shop_components c ON c.variant=v.id JOIN shop_inventory i ON i.id=c.item WHERE ${where}`);
  return [...Map.groupBy(rows, (row) => row.variant).values()].map(totals);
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
