import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { termOf } from "../catalogue/terms.ts";
import type { StaffInput } from "../contract/staff.ts";

const readCounts = rowsOf(Schema.Struct({ term: Schema.String, products: Schema.Int }));

/** A product counts once, in however many languages it is published. */
export const countInCategories = Effect.fnUntraced(function* ({
  categories,
}: StaffInput<"shop.category_counts">) {
  const { sql } = yield* Database;
  const rows = yield* readCounts(sql`SELECT term, count(DISTINCT product) AS products
    FROM shop_terms WHERE ${isOneOf(sql, "term", categories.map(termOf.category))} GROUP BY term`);
  const counts = new Map(rows.map(({ term, products }) => [term, products]));
  return categories.map((category) => ({
    category,
    products: counts.get(termOf.category(category)) ?? 0,
  }));
});
