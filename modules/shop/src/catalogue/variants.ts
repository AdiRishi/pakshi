import { refuseIf } from "@repo/data";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

const ofAnother = staffRefusal("invalid", forStaff.said("variant.taken"));

export interface ProductVariant {
  readonly product: string;
  readonly variant: string;
}

/**
 * Gives new variants to their products, before anybody has counted them. A variant belongs to one
 * product for good, so the batch fails if another one has it.
 */
export const takeVariants = Effect.fnUntraced(function* (pairs: readonly ProductVariant[]) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  const listed = JSON.stringify(pairs.map(({ product, variant }) => [product, variant]));
  const variants = sql`SELECT value ->> 0 AS product, value ->> 1 AS variant FROM json_each(${listed})`;
  return [
    sql<object>`INSERT INTO shop_variants (id, product) SELECT variant, product FROM (${variants})
      WHERE true ON CONFLICT (id) DO NOTHING`,
    sql<object>`INSERT INTO shop_items (id) SELECT variant FROM (${variants}) WHERE true ON CONFLICT DO NOTHING`,
    sql<object>`INSERT INTO shop_levels (item,location) SELECT variant,'main' FROM (${variants}) WHERE true ON CONFLICT DO NOTHING`,
    sql<object>`INSERT INTO shop_components (variant,item,units)
      SELECT n.variant,n.variant,1 FROM (${variants}) n JOIN shop_variants v ON v.id=n.variant
      WHERE v.component_revision=0 ON CONFLICT DO NOTHING`,
    refuse(
      ofAnother,
      sql`SELECT 1 FROM (${variants}) n JOIN shop_variants v ON v.id = n.variant
        WHERE v.product <> n.product`,
    ),
  ];
});
