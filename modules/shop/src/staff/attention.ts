import { Call, Database, type FindAttention, type Noticed } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** Nobody counts further than this at a glance. */
const most = 100;

/** Orders that wait to be sent, and why nobody can buy: no stock was counted, or no delivery is there. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const [waiting] = yield* sql<{ count: number; oldest: number | null }>`
    SELECT count(*) AS count, min(paid_at) AS oldest FROM (SELECT paid_at FROM shop_orders
      WHERE state = 'paid' AND ready_at IS NULL ORDER BY paid_at LIMIT ${most})`;
  const [prices] = yield* sql<{ missing: number }>`SELECT NOT EXISTS
      (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS missing`;
  const [uncounted] = yield* sql<{ count: number }>`SELECT count(*) AS count FROM
    (SELECT 1 FROM shop_variants
      WHERE on_sale = 1 AND stock IS NOT NULL AND counted = 0 LIMIT ${most})`;
  return [
    ...(uncounted?.count
      ? [
          {
            needs: "stock.edit",
            section: "waiting",
            title: { en: "Stock to count", fr: "Stock à compter" },
            detail: {
              en: "Nobody can buy these until you say how many there are.",
              fr: "Personne ne peut les acheter avant que vous indiquiez leur nombre.",
            },
            count: uncounted.count,
            at: null,
            by: null,
            opens: { place: "stock" },
          } satisfies Noticed,
        ]
      : []),
    ...(waiting?.count
      ? [
          {
            needs: "orders.fulfil",
            section: "waiting",
            title: { en: "Orders to pack", fr: "Commandes à préparer" },
            count: waiting.count,
            at: waiting.oldest,
            by: null,
            opens: { place: "orders" },
          } satisfies Noticed,
        ]
      : []),
    ...(prices?.missing
      ? [
          {
            needs: "settings.edit",
            section: "problem",
            title: { en: "Nobody can buy yet", fr: "Personne ne peut encore acheter" },
            detail: {
              en: "The shop has products, and no price for the delivery.",
              fr: "La boutique a des articles, mais aucun prix de livraison.",
            },
            count: null,
            at: null,
            by: null,
            opens: { place: "deliveries" },
          } satisfies Noticed,
        ]
      : []),
  ];
});
