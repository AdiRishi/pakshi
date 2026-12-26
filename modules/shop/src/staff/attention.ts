import {
  Call,
  Database,
  type FindAttention,
  type FindWaiting,
  mayDo,
  mostCounted,
  type Waiting,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { forStaff } from "../texts/staff/index.ts";

/** Orders to pack, and what nobody can buy yet because staff haven't counted it. */
export const findWaiting: FindWaiting<Database> = Effect.gen(function* () {
  const { release, staff } = yield* Call;
  if (!release.definition.shop) return [];
  const { sql } = yield* Database;
  const [orders] = mayDo(staff, "orders.fulfil")
    ? yield* sql<{ count: number; oldest: number | null }>`
        SELECT count(*) AS count, min(paid_at) AS oldest FROM (SELECT paid_at FROM shop_orders
          WHERE state = 'paid' AND ready_at IS NULL ORDER BY paid_at LIMIT ${mostCounted})`
    : [];
  const [uncounted] = mayDo(staff, "stock.edit")
    ? yield* sql<{ count: number }>`SELECT count(*) AS count FROM (SELECT 1 FROM shop_variants
        WHERE on_sale = 1 AND stock IS NOT NULL AND counted = 0 LIMIT ${mostCounted})`
    : [];
  const all: readonly Waiting[] = [
    {
      needs: "stock.edit",
      title: forStaff.said("home.count"),
      detail: forStaff.said("home.countWhy"),
      count: uncounted?.count ?? 0,
      oldest: null,
      newest: null,
      opens: { place: "stock" },
    },
    {
      needs: "orders.fulfil",
      title: forStaff.said("home.pack"),
      count: orders?.count ?? 0,
      oldest: orders?.oldest ?? null,
      // They are packed in their order.
      newest: null,
      opens: { place: "orders" },
    },
  ];
  return all.filter(({ count }) => count > 0);
});

/** Why nobody can buy: there is no delivery. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const [prices] = yield* sql<{ missing: number }>`SELECT NOT EXISTS
      (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS missing`;
  if (!prices?.missing) return [];
  return [
    {
      needs: "settings.edit",
      section: "problem",
      title: forStaff.said("home.noDelivery"),
      detail: forStaff.said("home.noDeliveryWhy"),
      count: null,
      at: null,
      by: null,
      opens: { place: "deliveries" },
    },
  ];
});
