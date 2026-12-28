import { productsCollection } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  availabilityFilter,
  ProductsForBuyers,
  ProductsWithStock,
  stockFilter,
} from "../contract/staff/products.ts";
import { marketById, markets } from "../prices/markets.ts";
import { available } from "../stock/free.ts";
import { isBuyable, pricedIn } from "./availability.ts";
import { termOf } from "./terms.ts";

const readWanted = Schema.decodeUnknownOption(ProductsWithStock);
const readForBuyers = Schema.decodeUnknownOption(ProductsForBuyers);
const readIds = rowsOf(Schema.Struct({ product: Schema.String }));

/** Published products by availability or missing prices in the chosen market. */
const forBuyers = Effect.fnUntraced(function* ({
  is,
  market,
  category,
}: typeof ProductsForBuyers.Type) {
  const { sql } = yield* Database;
  const among = market === undefined ? yield* markets() : [yield* marketById(market)];
  const matches =
    is === "unpriced"
      ? sql`EXISTS (SELECT 1 FROM shop_variants v WHERE v.product = t.product
        AND v.on_sale = 1 AND NOT ${yield* pricedIn(among)})`
      : yield* isBuyable(among);
  const found = yield* readIds(sql`SELECT t.product
    FROM (SELECT DISTINCT product FROM shop_variants WHERE on_sale = 1) t
    WHERE ${is === "blocked" ? sql`NOT ${matches}` : matches} AND ${
      category === undefined
        ? sql`1`
        : sql`EXISTS (SELECT 1 FROM shop_terms s
            WHERE s.product = t.product AND s.term = ${termOf.category(category)})`
    }`);
  return { ids: found.map(({ product }) => product), needs: "products.read" as const };
});

/** The products that a list of staff finds by what buyers can get, or by their stock. One size is enough. */
export const fittingProducts = Effect.fnUntraced(function* ({
  collection,
  filter,
  wanted,
}: {
  readonly collection: string;
  readonly filter: string;
  readonly wanted: Json;
}) {
  if (collection !== productsCollection) return null;
  if (filter === availabilityFilter) {
    const asked = Option.getOrUndefined(readForBuyers(wanted));
    return asked === undefined ? null : yield* forBuyers(asked);
  }
  if (filter !== stockFilter) return null;
  const asked = Option.getOrUndefined(readWanted(wanted));
  if (asked === undefined) return null;
  const { sql } = yield* Database;
  const fits =
    asked === "uncounted"
      ? sql`counted = 0`
      : asked === "sold_out"
        ? sql`counted = 1 AND ${yield* available} <= 0`
        : sql`low_since IS NOT NULL`;
  const found = yield* readIds(sql`SELECT DISTINCT product FROM shop_variants v
    WHERE on_sale = 1 AND stock IS NOT NULL AND ${fits}`);
  return { ids: found.map(({ product }) => product), needs: "stock.edit" as const };
});
