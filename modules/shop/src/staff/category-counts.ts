import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { isBuyable } from "../catalogue/availability.ts";
import { termOf } from "../catalogue/terms.ts";
import type { StaffInput } from "../contract/staff.ts";
import { markets } from "../prices/markets.ts";

const readCounts = rowsOf(
  Schema.Struct({ term: Schema.String, products: Schema.Int, buyable: Schema.Int }),
);

/** A product counts once, in however many languages it is published. */
export const countInCategories = Effect.fnUntraced(function* ({
  categories,
}: StaffInput<"shop.category_counts">) {
  const { sql } = yield* Database;
  const rows = yield* readCounts(sql`SELECT term, count(*) AS products,
      sum(${yield* isBuyable(yield* markets())}) AS buyable
    FROM (SELECT DISTINCT term, product FROM shop_terms
      WHERE ${isOneOf(sql, "term", categories.map(termOf.category))}) t GROUP BY term`);
  const counts = new Map(rows.map(({ term, ...count }) => [term, count]));
  return categories.map((category) => ({
    category,
    ...(counts.get(termOf.category(category)) ?? { products: 0, buyable: 0 }),
  }));
});
