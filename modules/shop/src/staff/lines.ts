import { wireMoney } from "@repo/definition/wire";
import {
  Call,
  mayDo,
  seesAmounts,
  Database,
  findNoted,
  isOneOf,
  rowsOf,
} from "@repo/module/runtime";
import { orderPayments } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import type { ListedOrder } from "../contract/orders.ts";
import { costOf, type LineRow, OrderRow, statusOf, stillTheirs, toSendOf } from "../orders/rows.ts";
import type { Shortage } from "../stock/allocation.ts";

/**
 * Count each receipt. After dispatch, keep counting a replacement bill while it is open.
 * Cash orders count only payments the couriers brought, excluding corrected reports.
 * Keep refunds separate so the original payment and what went back can both be shown.
 */
export const receipts = (sql: SqlClient, where: Statement<object>) =>
  sql`
    SELECT o.id, o.paid_at, p.id AS payment, p.amount, p.refunded, p.lost
    FROM (SELECT id, payment_id, pay_by, paid_at FROM shop_orders WHERE ${where}) o
    JOIN (${sql.literal(orderPayments)}) p ON p.goods = o.id
      AND (p.arrived OR (o.pay_by = 'online' AND o.paid_at IS NOT NULL AND p.id = o.payment_id))`;

const readReceipts = rowsOf(
  Schema.Struct({
    id: OrderRow.fields.id,
    payment: Schema.String,
    amount: Schema.Int,
    refunded: Schema.Int,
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

export const orderAccess = Effect.map(Call, (call) => {
  const staff = call.staff ?? call.pressedBy;
  const payments = seesAmounts({ staff, release: call.release });
  const contacts =
    (call.actor === "business" && !staff) ||
    mayDo(staff, "orders.edit") ||
    mayDo(staff, "people.read");
  return {
    payments,
    contacts,
    money: (amount: number, currency: string) =>
      payments ? wireMoney(amount, currency) : { $money: null },
  };
});

/** An order as every list of staff has it. */
export const orderLine = (
  access: Effect.Success<typeof orderAccess>,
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
    revision: order.revision,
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
    buyer: access.contacts
      ? { name: order.name ?? "", email: order.email ?? "" }
      : { name: "", email: "" },
    things: (waiting.length ? waiting : stillTheirs(order, lines)).map(
      ({ title, options, quantity }) => ({
        title,
        options,
        quantity,
      }),
    ),
    town: access.contacts ? (order.address?.city ?? null) : null,
    delivery: delivery.title,
    total: access.money(total, order.currency),
    isDueAtDoor: order.pay_by === "cash" && order.paid_at === null && order.status === "placed",
    refunded: refunded > 0 ? access.money(refunded, order.currency) : null,
    at: order.placed_at ?? order.updated_at,
  };
};
