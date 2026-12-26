import {
  Call,
  checkRows,
  Database,
  type FindAttention,
  type FindWaiting,
  mayDo,
  mostCounted,
  type Waiting,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { findOrders } from "../orders/rows.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findQueues } from "./list.ts";

/** Orders to send and to collect, and what nobody can buy yet because staff haven't counted it. */
export const findWaiting: FindWaiting<Database> = Effect.gen(function* () {
  const { release, staff } = yield* Call;
  if (!release.definition.shop) return [];
  const { sql } = yield* Database;
  const queues = mayDo(staff, "orders.fulfil") ? yield* findQueues : [];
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
    ...queues.map(({ show, count, oldest }): Waiting => ({
      needs: "orders.fulfil",
      title: forStaff.said(`home.${show}`),
      count,
      oldest,
      // They are packed in their order.
      newest: null,
      opens: { place: "orders", show },
    })),
  ];
  return all.filter(({ count }) => count > 0);
});

const mostUnpaid = 10;
const mostStranded = 10;
const checkStranded = checkRows(
  Schema.Struct({
    number: Schema.Int,
    state: Schema.Literals(["back", "lost"]),
    reported_at: Schema.Int,
  }),
);

/**
 * Why nobody can buy, what buyers have paid for and isn't there, parcels that didn't arrive, and orders
 * that nobody paid in time.
 */
export const findAttention: FindAttention<Database> = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return [];
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* sql<{ noDelivery: number; short: number }>`SELECT
    NOT EXISTS (SELECT 1 FROM shop_deliveries) AND EXISTS (SELECT 1 FROM shop_variants) AS "noDelivery",
    (SELECT count(*) FROM (SELECT 1 FROM shop_variants WHERE stock < 0 LIMIT ${mostCounted})) AS short`;
  // The clock has ended all others.
  const unpaid = yield* findOrders(sql`status = 'placed' AND paid_at IS NULL AND pay_until <= ${now}
    AND fulfilment_state IN ('packed', 'part_sent') ORDER BY pay_until LIMIT ${mostUnpaid}`);
  const stranded = yield* checkStranded(
    yield* sql<object>`SELECT o.number, p.state, p.reported_at FROM shop_parcels p
      JOIN shop_orders o ON o.id = p.order_id
      WHERE p.state IN ('back', 'lost') AND p.decided IS NULL
      ORDER BY p.reported_at, p.id LIMIT ${mostStranded}`,
  );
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
    ...stranded.map(
      ({ number, state, reported_at: at }) =>
        ({
          ...problem,
          needs: "orders.fulfil",
          title: forStaff.said(`home.${state}`, { number: String(number) }),
          detail: forStaff.said("home.strandedWhy"),
          at,
          opens: { place: "order", id: String(number) },
        }) as const,
    ),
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
