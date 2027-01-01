import { moneyOf } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { checkPerson, Database, isOneOf, rowsOf, transaction } from "@repo/module/runtime";
import { orderMovements, paymentsByOrder } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { orders } from "../contract/orders.ts";
import { allocationsFor } from "../orders/allocations.ts";
import { dueAtDoor } from "../orders/cash.ts";
import { summarizeFunding } from "../orders/funding.ts";
import { parcelsOf } from "../orders/parcels.ts";
import { creditsFor, readRefundHistory } from "../orders/refunds.ts";
import { readReturns } from "../orders/returned.ts";
import { findOrders, itemsIn, linesOf, namedItems, statusOf } from "../orders/rows.ts";
import { salesActivity, testPurchase } from "../orders/sales.ts";
import { paymentPurpose } from "../rules/settlement.ts";

const readTotals = rowsOf(
  Schema.Struct({
    currency: Schema.String,
    first: Schema.Int,
    orders: Schema.Int,
    paid: Schema.Int,
    refunded: Schema.Int,
    disputed: Schema.Int,
    goingBack: Schema.Int,
  }),
);

const recent = 10;

export const customerHistory = Effect.fn("orders.history")(function* ({
  person,
}: InputOf<typeof orders, "history">) {
  yield* checkPerson(["people.read", "orders.read", "payments.read"]);
  const { sql } = yield* Database;
  const placed = sql`person_id = ${person} AND placed_at IS NOT NULL AND NOT ${sql.literal(testPurchase)}`;
  const movements = orderMovements(
    sql,
    0,
    Number.MAX_SAFE_INTEGER,
    sql`SELECT id FROM shop_orders WHERE ${placed}`,
  );
  const totals = yield* readTotals(sql`
    SELECT o.currency, min(m.at) AS first, count(DISTINCT m.id) AS orders,
        sum(iif(kind = 'payment', amount, 0)) AS paid,
        sum(iif(kind = 'refund', amount, 0)) AS refunded,
        sum(iif(kind = 'dispute', amount, 0)) AS disputed,
        sum(iif(kind = 'pending', amount, 0)) AS goingBack
    FROM (${salesActivity(sql, movements)}) m JOIN shop_orders o ON o.id = m.id
    GROUP BY o.currency ORDER BY o.currency`);
  const found = yield* findOrders(
    sql`${placed} ORDER BY placed_at DESC, id DESC LIMIT ${recent + 1}`,
  );
  const latest = found.slice(0, recent);
  const ids = latest.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const payments = yield* paymentsByOrder(ids);
  const allocations = yield* allocationsFor(ids);
  const parcels = yield* parcelsOf(ids);
  const selected = isOneOf(sql, "order_id", ids);
  const returns = yield* readReturns(
    sql`SELECT * FROM shop_returns WHERE ${selected} ORDER BY at DESC, id`,
  );
  const credits = yield* creditsFor(ids);
  const refunds = yield* readRefundHistory(
    sql`SELECT id,order_id,inspection,at FROM shop_refunds WHERE ${selected} ORDER BY at DESC, id`,
  );
  return {
    totals: totals.map(({ currency, first, orders, paid, refunded, disputed, goingBack }) => ({
      first,
      orders,
      paid: wireMoney(paid, currency),
      refunded: wireMoney(refunded, currency),
      disputed: wireMoney(disputed, currency),
      goingBack: wireMoney(goingBack, currency),
      retained: moneyOf(paid, currency).minus(
        moneyOf(refunded, currency),
        moneyOf(disputed, currency),
      ).wire,
    })),
    hasMore: found.length > recent,
    orders: latest.map((order) => {
      const { id, currency } = order;
      const orderLines = lines.get(id) ?? [];
      const bills = payments.get(id) ?? [];
      const sent = parcels.get(id) ?? [];
      return {
        id,
        number: String(order.reference),
        at: order.placed_at ?? order.updated_at,
        status: statusOf(order),
        things: namedItems(itemsIn(orderLines)),
        funding: summarizeFunding(
          order,
          orderLines,
          dueAtDoor(order, orderLines, sent),
          bills,
          allocations,
        ),
        payments: bills
          .filter((p) => !p.isMistaken && p.state !== "closed")
          .map(
            (p) =>
              ({
                id: p.id,
                purpose: paymentPurpose(order, p),
                paidAt: p.paidAt,
                amount: wireMoney(p.amount, currency),
              }) as const,
          ),
        parcels: sent.flatMap(({ number, courier, sent_at }) =>
          sent_at === null ? [] : [{ number, courier, at: sent_at }],
        ),
        returns: returns
          .filter((row) => row.order_id === id)
          .map(({ id, origin, resolution, at, parcel }) => ({
            id,
            from: origin,
            resolution,
            at,
            parcel,
          })),
        refunds: refunds
          .filter((row) => row.order_id === id)
          .map(({ id, inspection, at }) => ({
            id,
            inspection,
            credits: credits.forRefund(id, currency),
            at,
          })),
      };
    }),
  };
}, transaction);
