import type { Database } from "@pakshi/runtime";
import {
  OrderQuantity,
  OrderTerms,
  type Order,
  type OwnOrders,
  type StockReturn,
} from "@repo/orders-contract";
import { and, sql, type SQL } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { orders } from "./tables.js";

const Terms = Schema.fromJsonString(OrderTerms);
const Returned = Schema.fromJsonString(Schema.Array(OrderQuantity));
const decodeTerms = Schema.decodeUnknownSync(Terms);
const decodeReturned = Schema.decodeUnknownSync(Returned);
export const encodeTerms = Schema.encodeSync(Terms);
export const encodeReturned = Schema.encodeSync(Returned);

/** Goods that have to go back to stock and are not there yet. */
const waiting = sql`FROM orders_actions a
  WHERE a.order_id = orders_records.order_id AND restore IS NOT NULL AND restored_at IS NULL`;
export const owesGoods = sql`EXISTS (SELECT 1 ${waiting})`;
const stockReturn = sql<StockReturn>`(SELECT CASE WHEN count(*) = 0 THEN NULL
  WHEN orders_records.failed_job IS NULL THEN 'pending' ELSE 'failed' END
  ${waiting})`;

/** Rounds down for each part of a line, and the last unit back brings the rest. */
function returnedValue({ terms, returned }: Pick<Order, "terms" | "returned">) {
  let value = 0;
  for (const { variantId, quantity } of returned) {
    const line = terms.lines.find((item) => item.variantId === variantId);
    if (line) value += Number((BigInt(line.total) * BigInt(quantity)) / BigInt(line.quantity));
  }
  return value;
}

export function openRecords({ db, run }: Database["Service"]) {
  /** The newest matching orders first. */
  const select = Effect.fnUntraced(function* (where: SQL | undefined, limit: number) {
    const rows = yield* run(
      db
        .select({ order: orders, stockReturn })
        .from(orders)
        .where(where)
        .orderBy(sql`${orders.createdAt} DESC, ${orders.orderId} DESC`)
        .limit(limit),
    );
    return rows.map(({ order, stockReturn: stock }) => {
      const terms = decodeTerms(order.terms);
      const returned = decodeReturned(order.returned);
      return {
        ...order,
        terms,
        returned,
        stockReturn: stock,
        returnedValue: returnedValue({ terms, returned }),
      };
    });
  });
  const find = Effect.fnUntraced(function* (where: SQL | undefined) {
    const [order] = yield* select(where, 1);
    return order ?? null;
  });
  const page = Effect.fnUntraced(function* (
    where: SQL | undefined,
    { cursor, limit = 25 }: OwnOrders,
  ) {
    const after =
      cursor === undefined
        ? undefined
        : sql`(${orders.createdAt}, ${orders.orderId}) < (
            SELECT created_at, order_id FROM orders_records WHERE order_id = ${cursor})`;
    const found = yield* select(and(where, after), limit + 1);
    const items = found.slice(0, limit);
    return { items, nextCursor: found.length > limit ? (items.at(-1)?.orderId ?? null) : null };
  });
  return { find, page };
}
export type Records = ReturnType<typeof openRecords>;
export type SavedOrder = NonNullable<Effect.Success<ReturnType<Records["find"]>>>;

/** What the buyer may see. The payment and whoever bought it stay with staff. */
export function receipt(order: SavedOrder): Order {
  const { orderId, number, contact, checkoutId, createdAt, status, amount, currency } = order;
  const { refunded, terms, tracking, returned } = order;
  const summary = { orderId, number, contact, checkoutId, createdAt, status, amount, currency };
  return { ...summary, refunded, terms, tracking, returned };
}
