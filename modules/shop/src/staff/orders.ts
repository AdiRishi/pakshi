import { wireMoney } from "@repo/definition";
import { Books } from "@repo/payments/runtime";
import { Database } from "@repo/runtime";
import { wordsOf } from "@repo/search/words";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import type { OrderLine, StaffInput, StaffOutput } from "../contract/staff.ts";
import { newer, older, pageOf, pageSize } from "../finding/pages.ts";
import { havingAll, type Term } from "../finding/terms.ts";
import {
  findOrders,
  isPlaced,
  linesOf,
  orderById,
  stillTheirs,
  type LineRow,
  type OrderRow,
  type PlacedOrder,
} from "../orders/rows.ts";
import { missingOrder } from "./refuse.ts";

/** What went back of the payments of these orders, by the ID of the order. */
export const refundedOf = Effect.fnUntraced(function* (orders: readonly OrderRow[]) {
  const { sql, payments } = yield* Books;
  const ids = orders.map(({ payment_id }) => payment_id);
  const found = yield* payments.find(
    sql`id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
  );
  const refunded = new Map(found.map((payment) => [payment.id, payment.refunded]));
  return (order: OrderRow) => refunded.get(order.payment_id ?? "") ?? 0;
});

export const statusOf = ({ state, ready_at: readyAt }: PlacedOrder): OrderLine["status"] =>
  state === "paid" && readyAt !== null ? "ready" : state;

const showLine = (order: PlacedOrder, lines: readonly LineRow[], refunded: number): OrderLine => ({
  id: order.id,
  number: String(order.number),
  status: statusOf(order),
  buyer: { name: order.name ?? "", email: order.email ?? "" },
  things: stillTheirs(lines).map(({ title, options, quantity }) => ({ title, options, quantity })),
  total: wireMoney(order.total, order.currency),
  refunded: refunded > 0 ? wireMoney(refunded, order.currency) : null,
  delivery: order.delivery_name ?? "",
  collects: order.collects,
  paidAt: order.paid_at ?? order.updated_at,
});

/** What somebody typed: a whole number, an address, or the beginnings of names. */
const termsIn = (typed: string): readonly Term[] => {
  const text = typed.trim().toLowerCase();
  if (text.includes("@")) return [{ text, isStart: true }];
  return wordsOf(text, "en").map((word) => ({ text: word, isStart: !/^\d+$/u.test(word) }));
};

/** Finds the orders that staff call this. `null` is all of them. */
const having = (sql: SqlClient, status: OrderLine["status"] | null) => {
  if (status === null) return sql`paid_at IS NOT NULL`;
  if (status === "paid") return sql`state = 'paid' AND ready_at IS NULL`;
  if (status === "ready") return sql`state = 'paid' AND ready_at IS NOT NULL`;
  return sql`state = ${status}`;
};

export const listOrders = Effect.fn("shop.orders")(function* ({
  status,
  search,
  cursor,
}: StaffInput<"shop.orders">) {
  const { sql } = yield* Database;
  const { where, isShort } = yield* havingAll(termsIn(search), {
    rows: sql`shop_order_terms WHERE 1`,
    owner: sql`order_id`,
    of: sql`shop_orders.id`,
  });
  // Whoever has waited longest is next.
  const waits = status === "paid" || status === "ready";
  const from = sql.literal(isShort ? "+" : "");
  const orders = yield* findOrders(sql`${having(sql, status)}
      AND ${(waits ? newer : older)(sql, cursor, { time: "paid_at", id: "id" })}
      AND ${where}
    ORDER BY ${waits ? sql`${from}paid_at, id` : sql`${from}paid_at DESC, id DESC`}
    LIMIT ${pageSize + 1}`);
  const { items, nextCursor } = pageOf(orders, (one) => [one.paid_at, one.id]);
  const lines = yield* linesOf(items.map(({ id }) => id));
  const refunded = yield* refundedOf(items);
  return {
    items: items
      .filter(isPlaced)
      .map((one) => showLine(one, lines.get(one.id) ?? [], refunded(one))),
    nextCursor,
  };
});

const mostCounted = 100;

export const countOrders = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const count = (found: Statement<object>) =>
    sql`(SELECT count(*) FROM (SELECT 1 FROM shop_orders WHERE ${found} LIMIT ${mostCounted}))`;
  const [counts] = yield* sql<StaffOutput<"shop.count_orders">>`SELECT
    ${count(sql`state = 'processing'`)} AS processing,
    ${count(having(sql, "paid"))} AS paid, ${count(having(sql, "ready"))} AS ready,
    ${count(having(sql, "sent"))} AS sent, ${count(having(sql, "collected"))} AS collected,
    ${count(having(sql, "cancelled"))} AS cancelled`;
  return counts ?? (yield* Effect.die(new Error("D1 counted nothing.")));
});

export const listAwaited = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const orders = yield* findOrders(
    sql`state = 'processing' ORDER BY updated_at LIMIT ${mostCounted}`,
  );
  const lines = yield* linesOf(orders.map(({ id }) => id));
  return orders.map((order) => ({
    id: order.id,
    number: String(order.number),
    buyer: { name: order.name ?? "", email: order.email ?? "" },
    total: wireMoney(order.total, order.currency),
    at: order.updated_at,
    payment: order.payment_id ?? "",
    things: (lines.get(order.id) ?? []).map(({ product, variant, title, options, quantity }) => ({
      product,
      variant,
      title,
      options,
      quantity,
    })),
  }));
});

export const placedOrder = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  return order && isPlaced(order) ? order : yield* missingOrder;
});

const Things = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({ line: Schema.String, quantity: Schema.Int, restock: Schema.Boolean }),
  ),
);
const readThings = Schema.decodeSync(Things);

interface ReturnRow {
  readonly things: string;
  readonly amount: number | null;
  readonly at: number;
  readonly by: string | null;
}

export const showOrder = Effect.fn("shop.order")(function* ({ id }: StaffInput<"shop.order">) {
  const { sql } = yield* Database;
  const order = yield* placedOrder(id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const refunded = yield* refundedOf([order]);
  const returns = yield* sql<ReturnRow>`SELECT things, amount, at, by FROM shop_returns
    WHERE order_id = ${id} ORDER BY at`;
  const money = (minor: number) => wireMoney(minor, order.currency);
  return {
    ...showLine(order, lines, refunded(order)),
    language: order.language,
    phone: order.phone,
    address: order.address,
    accountId: order.account_id,
    lines: lines.map(({ price, total, note, ...line }) => ({
      id: line.id,
      product: line.product,
      variant: line.variant,
      title: line.title,
      options: line.options,
      sku: line.sku,
      note: note || null,
      quantity: line.quantity,
      returned: line.returned,
      price: money(price),
      total: money(total),
    })),
    discount: order.code === null ? null : { code: order.code, amount: money(order.discount) },
    deliveryPrice: money(order.delivery),
    tax: order.tax === null ? null : money(order.tax),
    trackingUrl: order.tracking_url,
    readyAt: order.ready_at,
    sentAt: order.sent_at,
    cancelledAt: order.cancelled_at,
    payment: order.payment_id ?? "",
    returns: returns.map(({ things, amount, at, by }) => ({
      at,
      by,
      things: readThings(things),
      amount: amount === null ? null : money(amount),
    })),
  };
});
