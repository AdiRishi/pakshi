import { wireMoney } from "@repo/definition/wire";
import { Database, findNoted, isOneOf, rowsOf } from "@repo/module/runtime";
import { orderPayments } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import type { ListedOrder } from "../contract/orders.ts";
import { costOf, type LineRow, OrderRow, statusOf, stillTheirs, toSendOf } from "../orders/rows.ts";
import type { Shortage } from "../stock/allocation.ts";

/**
 * Prepaid orders count their current bill, even if a replacement is still open after dispatch.
 * Cash orders count only payments the couriers brought, excluding corrected reports.
 * Keep refunds separate so the original payment and what went back can both be shown.
 */
export const receipts = (sql: SqlClient, where: Statement<object>) =>
  sql`
    SELECT o.id, o.paid_at, p.id AS payment, p.amount, p.refunded, p.lost
    FROM (SELECT id, payment_id, pay_by, paid_at FROM shop_orders WHERE ${where}) o
    JOIN (${sql.literal(orderPayments)}) p ON p.goods = o.id
      AND iif(o.pay_by = 'cash', p.arrived, p.id = o.payment_id)`;

const readReceipts = rowsOf(
  Schema.Struct({
    id: OrderRow.fields.id,
    paid_at: OrderRow.fields.paid_at,
    payment: Schema.String,
    amount: Schema.Int,
    refunded: Schema.Int,
    lost: Schema.Int,
  }),
);

export const receiptsOf = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readReceipts(receipts(sql, isOneOf(sql, "id", ids)));
  const grouped = Map.groupBy(rows, (receipt) => receipt.id);
  return (id: string) => {
    const payments = grouped.get(id) ?? [];
    return {
      payments,
      paid: payments.reduce((sum, one) => sum + one.amount, 0),
      refunded: payments.reduce((sum, one) => sum + one.refunded, 0),
    };
  };
});

/** Says which of these orders staff have written a note about. */
export const notedAmong = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const ids = sql<object>`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  return yield* findNoted({ kind: "order", ids });
});

/** An order as every list of staff has it. */
export const orderLine = (
  order: OrderRow,
  lines: readonly LineRow[],
  refunded: number,
  missingOf: (line: LineRow) => Shortage,
  hasNotes: boolean,
  label: ListedOrder["label"],
): ListedOrder => {
  const { total, delivery } = costOf(lines);
  const waiting = toSendOf(order, lines);
  return {
    id: order.id,
    number: order.number === null ? null : String(order.number),
    status: statusOf(order),
    missing: lines.reduce((sum, line) => sum + missingOf(line).missing, 0),
    waiting: lines.reduce((sum, line) => sum + missingOf(line).waiting, 0),
    comesOn:
      lines
        .flatMap((line) => missingOf(line).comesOn ?? [])
        .sort()
        .at(-1) ?? null,
    hasNotes,
    label,
    buyer: { name: order.name ?? "", email: order.email ?? "" },
    things: (waiting.length ? waiting : stillTheirs(order, lines)).map(
      ({ title, options, quantity }) => ({
        title,
        options,
        quantity,
      }),
    ),
    town: order.address?.city ?? null,
    delivery: delivery.title,
    total: wireMoney(total, order.currency),
    isDueAtDoor: order.pay_by === "cash" && order.paid_at === null && order.status === "placed",
    refunded: refunded > 0 ? wireMoney(refunded, order.currency) : null,
    at: order.placed_at ?? order.updated_at,
  };
};
