import { Call, Database, type FindAttention, type Noticed } from "@repo/runtime";
import * as Effect from "effect/Effect";

/** Nobody counts further than this at a glance. */
const most = 100;

/** Orders that wait to be sent, and a shop where nobody can buy because it has no delivery. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const [waiting] = yield* sql<{ count: number; oldest: number | null }>`
    SELECT count(*) AS count, min(paid_at) AS oldest FROM (SELECT paid_at FROM shop_orders
      WHERE state = 'paid' ORDER BY paid_at LIMIT ${most})`;
  const [prices] = yield* sql<{ missing: number }>`SELECT NOT EXISTS
      (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS missing`;
  return [
    ...(waiting?.count
      ? [
          {
            area: "records",
            section: "waiting",
            title: { en: "Orders to send", fr: "Commandes à envoyer" },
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
            area: "money",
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
