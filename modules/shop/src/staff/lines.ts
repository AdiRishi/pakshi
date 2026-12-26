import { wireMoney } from "@repo/definition/wire";
import { Database, findNoted, isOneOf } from "@repo/module/runtime";
import { Books } from "@repo/payments";
import * as Effect from "effect/Effect";

import type { ListedOrder } from "../contract/orders.ts";
import {
  costOf,
  type LineRow,
  type OrderRow,
  statusOf,
  stillTheirs,
  toSendOf,
} from "../orders/rows.ts";
import type { Shortage } from "../stock/allocation.ts";

/** What went back of the payments of these orders. */
export const refundedOf = Effect.fnUntraced(function* (orders: readonly OrderRow[]) {
  const { sql, payments } = yield* Books;
  const ids = orders.flatMap(({ payment_id }) => payment_id ?? []);
  const found = yield* payments.find(isOneOf(sql, "id", ids));
  const refunded = new Map(found.map((payment) => [payment.id, payment.refunded]));
  return (order: OrderRow) => refunded.get(order.payment_id ?? "") ?? 0;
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
    refunded: refunded > 0 ? wireMoney(refunded, order.currency) : null,
    at: order.placed_at ?? order.updated_at,
  };
};
