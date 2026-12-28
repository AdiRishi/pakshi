import { type SiteDefinition, shopCurrency } from "@repo/definition";
import { Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const readMissing = rowsOf(Schema.Struct({ products: Schema.Int }));

/** Says before a release that sells in another currency how much of the shop would have no price. */
export const withoutPrices = Effect.fnUntraced(function* (
  live: SiteDefinition,
  next: SiteDefinition,
) {
  const [before, after] = [live, next].map(({ payments }) => shopCurrency(payments));
  if (!live.shop || !next.shop || after === undefined || before === after) return [];
  const { sql } = yield* Database;
  const [row] = yield* Effect.orDie(
    readMissing(sql`
      SELECT count(DISTINCT v.product) AS products FROM shop_variants v
      WHERE v.on_sale = 1 AND NOT EXISTS (SELECT 1 FROM shop_prices p
        WHERE p.variant = v.id AND p.market = 'default' AND p.currency = ${after} AND p.price IS NOT NULL)`),
  );
  const products = row?.products ?? 0;
  return products
    ? [
        `The shop sells in ${after} from now on, and ${products === 1 ? "1 product has" : `${products} products have`} no price in it. Nobody can buy them before staff write one.`,
      ]
    : [];
});
