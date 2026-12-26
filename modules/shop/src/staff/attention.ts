import {
  Call,
  Database,
  type FindAttention,
  type FindWaiting,
  mayDo,
  mostCounted,
  type Waiting,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findOrders } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";

/** Orders to pack, and what nobody can buy yet because staff haven't counted it. */
export const findWaiting: FindWaiting<Database> = Effect.gen(function* () {
  const { release, staff } = yield* Call;
  if (!release.definition.shop) return [];
  const { sql } = yield* Database;
  const [orders] = mayDo(staff, "orders.fulfil")
    ? yield* sql<{ count: number; oldest: number | null }>`
        SELECT count(*) AS count, min(paid_at) AS oldest FROM (SELECT paid_at FROM shop_orders
          WHERE ${hasStatus(sql, "to_send", "to_collect")} ORDER BY paid_at LIMIT ${mostCounted})`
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

const mostUnpaid = 10;

/** Why nobody can buy, what buyers have paid for and isn't there, and orders that nobody paid in time. */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* sql<{ noDelivery: number; short: number }>`SELECT
    NOT EXISTS (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS "noDelivery",
    (SELECT count(*) FROM (SELECT 1 FROM shop_variants WHERE stock < 0 LIMIT ${mostCounted})) AS short`;
  // The clock has ended all others.
  const unpaid = yield* findOrders(sql`status = 'placed' AND paid_at IS NULL AND pay_until <= ${now}
    AND fulfilment_state = 'packed' ORDER BY pay_until LIMIT ${mostUnpaid}`);
  const problem = { section: "problem", count: null, at: null, by: null } as const;
  return [
    ...(found?.noDelivery
      ? [
          {
            ...problem,
            needs: "settings.edit",
            title: forStaff.said("home.noDelivery"),
            detail: forStaff.said("home.noDeliveryWhy"),
            opens: { place: "deliveries" },
          } as const,
        ]
      : []),
    ...(found?.short
      ? [
          {
            ...problem,
            needs: "stock.edit",
            title: forStaff.said("home.short"),
            detail: forStaff.said("home.shortWhy"),
            count: found.short,
            opens: { place: "stock" },
          } as const,
        ]
      : []),
    ...unpaid.map(
      ({ number, payment_id: payment, pay_until: at }) =>
        ({
          ...problem,
          needs: "payments.record",
          title: forStaff.said("home.unpaid", { number: String(number) }),
          detail: forStaff.said("home.unpaidWhy"),
          at,
          opens: { place: "payment", id: payment ?? "" },
        }) as const,
    ),
  ];
});
