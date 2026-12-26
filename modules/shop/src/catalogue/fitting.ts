import { productsCollection } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { ProductsWithStock, stockFilter } from "../contract/staff/products.ts";
import { available } from "../stock/free.ts";

const readWanted = Schema.decodeUnknownOption(ProductsWithStock);
const readIds = rowsOf(Schema.Struct({ product: Schema.String }));

/** The products that a list of staff finds by their stock. One size is enough. */
export const fittingProducts = Effect.fnUntraced(function* ({
  collection,
  filter,
  wanted,
}: {
  readonly collection: string;
  readonly filter: string;
  readonly wanted: Json;
}) {
  if (collection !== productsCollection || filter !== stockFilter) return null;
  const asked = Option.getOrUndefined(readWanted(wanted));
  if (asked === undefined) return null;
  const { sql } = yield* Database;
  const fits =
    asked === "uncounted"
      ? sql`counted = 0`
      : asked === "sold_out"
        ? sql`counted = 1 AND stock <= 0 AND ${yield* available} <= 0`
        : sql`low_since IS NOT NULL`;
  const found = yield* readIds(sql`SELECT DISTINCT product FROM shop_variants v
    WHERE on_sale = 1 AND stock IS NOT NULL AND ${fits}`);
  return { ids: found.map(({ product }) => product), needs: "stock.edit" as const };
});
