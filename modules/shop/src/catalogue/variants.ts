import { refuseIf } from "@repo/data";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

const ofAnother = staffRefusal("invalid", {
  en: "One of these variants belongs to another product. Remove it here and add it again, so that it gets a price and a stock of its own.",
  fr: "Une de ces variantes appartient à un autre article. Retirez-la ici et ajoutez-la de nouveau, pour qu'elle ait son propre prix et son propre stock.",
});

export interface ProductVariant {
  readonly product: string;
  readonly variant: string;
}

/**
 * Gives new variants to their products, before anybody has counted them. A variant belongs to one
 * product for good, so the batch fails if another one has it.
 */
export const takeVariants = Effect.fnUntraced(function* (variants: Statement<ProductVariant>) {
  const { sql } = yield* Database;
  const refuse = yield* refuseIf;
  return [
    sql<object>`INSERT INTO shop_variants (id, product) SELECT variant, product FROM (${variants})
      WHERE true ON CONFLICT (id) DO NOTHING`,
    refuse(
      ofAnother,
      sql`SELECT 1 FROM (${variants}) n JOIN shop_variants v ON v.id = n.variant
        WHERE v.product <> n.product`,
    ),
  ];
});
