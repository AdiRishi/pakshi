import { readerOf } from "@repo/definition/texts";
import { wireMoney } from "@repo/definition/wire";
import { Database, staffReader } from "@repo/module/runtime";
import { Books, refundsOf } from "@repo/payments";
import { wordsOf } from "@repo/search";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import type { ListedOrder, StaffInput, StaffOutput } from "../contract/staff.ts";
import { newer, older, pageOf, pageSize } from "../finding/pages.ts";
import { havingAll, type Term } from "../finding/terms.ts";
import {
  costOf,
  findOrders,
  isShown,
  itemsIn,
  type LineRow,
  linesOf,
  type OrderRow,
  presentAddress,
  type ShownOrder,
  statusOf,
  stillTheirs,
} from "../orders/rows.ts";
import { shownOrder } from "./refuse.ts";
import { canComeBack } from "./returns.ts";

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

const listed = (order: ShownOrder, lines: readonly LineRow[], refunded: number): ListedOrder => {
  const { total, delivery } = costOf(lines);
  return {
    id: order.id,
    number: String(order.number),
    status: statusOf(order),
    buyer: { name: order.name ?? "", email: order.email ?? "" },
    things: stillTheirs(lines).map(({ title, options, quantity }) => ({
      title,
      options,
      quantity,
    })),
    total: wireMoney(total, order.currency),
    refunded: refunded > 0 ? wireMoney(refunded, order.currency) : null,
    delivery: delivery.title,
    collects: order.collects,
    paidAt: order.paid_at,
  };
};

/** What somebody typed: a whole number, an address, or the beginnings of names. */
const termsIn = (typed: string): readonly Term[] => {
  const text = typed.trim().toLowerCase();
  if (text.includes("@")) return [{ text, isStart: true }];
  return wordsOf(text, "en").map((word) => ({ text: word, isStart: !/^\d+$/u.test(word) }));
};

/** What is true of the orders that staff call this. */
export const hasStatus = (sql: SqlClient, status: ListedOrder["status"]) => {
  if (status === "cancelled") return sql`status = 'cancelled' AND paid_at IS NOT NULL`;
  const placed = sql`status = 'placed' AND paid_at IS NOT NULL`;
  switch (status) {
    case "paid":
      return sql`${placed} AND fulfilment_state IN ('unsent', 'packed')
        AND (fulfilment_state = 'unsent' OR collects = 0)`;
    case "ready":
      return sql`${placed} AND fulfilment_state = 'packed' AND collects = 1`;
    case "sent":
      return sql`${placed} AND fulfilment_state = 'sent'`;
    case "collected":
      return sql`${placed} AND fulfilment_state = 'delivered'`;
  }
};

/** Orders whose money the bank has. Staff hear of the others that wait where they wrote down the money. */
const isAwaited = (sql: SqlClient) =>
  sql`status = 'placed' AND paid_at IS NULL AND pay_until IS NULL`;

export const listOrders = Effect.fn("shop.orders")(function* (
  { status, search, cursor }: StaffInput<"shop.orders">,
  most = pageSize,
) {
  const { sql } = yield* Database;
  const { where, isShort } = yield* havingAll(termsIn(search), {
    rows: sql`shop_order_terms WHERE 1`,
    owner: sql`order_id`,
    of: sql`shop_orders.id`,
  });
  // Whoever has waited longest is next.
  const waits = status === "paid" || status === "ready";
  const from = sql.literal(isShort ? "+" : "");
  const orders =
    yield* findOrders(sql`${status === null ? sql`paid_at IS NOT NULL` : hasStatus(sql, status)}
      AND ${(waits ? newer : older)(sql, cursor, { time: "paid_at", id: "id" })}
      AND ${where}
    ORDER BY ${waits ? sql`${from}paid_at, id` : sql`${from}paid_at DESC, id DESC`}
    LIMIT ${most + 1}`);
  const { items, nextCursor } = pageOf(orders, (one) => [one.paid_at, one.id], most);
  const lines = yield* linesOf(items.map(({ id }) => id));
  const refunded = yield* refundedOf(items);
  return {
    items: items.filter(isShown).map((one) => listed(one, lines.get(one.id) ?? [], refunded(one))),
    nextCursor,
  };
});

const mostCounted = 100;

export const countOrders = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const count = (found: Statement<object>) =>
    sql`(SELECT count(*) FROM (SELECT 1 FROM shop_orders WHERE ${found} LIMIT ${mostCounted}))`;
  const [counts] = yield* sql<StaffOutput<"shop.count_orders">>`SELECT
    ${count(isAwaited(sql))} AS processing,
    ${count(hasStatus(sql, "paid"))} AS paid, ${count(hasStatus(sql, "ready"))} AS ready,
    ${count(hasStatus(sql, "sent"))} AS sent, ${count(hasStatus(sql, "collected"))} AS collected,
    ${count(hasStatus(sql, "cancelled"))} AS cancelled`;
  return counts ?? (yield* Effect.die(new Error("The database counted nothing.")));
});

export const listAwaited = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const orders = yield* findOrders(sql`${isAwaited(sql)} ORDER BY placed_at LIMIT ${mostCounted}`);
  const lines = yield* linesOf(orders.map(({ id }) => id));
  return orders.map((order) => ({
    id: order.id,
    number: String(order.number),
    buyer: { name: order.name ?? "", email: order.email ?? "" },
    total: wireMoney(costOf(lines.get(order.id) ?? []).total, order.currency),
    at: order.placed_at ?? order.updated_at,
    payment: order.payment_id ?? "",
    things: itemsIn(lines.get(order.id) ?? []).map(
      ({ product, variant, title, options, quantity }) => ({
        product: product ?? "",
        variant: variant ?? "",
        title,
        options,
        quantity,
      }),
    ),
  }));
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
  const order = yield* shownOrder(id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const refunded = yield* refundedOf([order]);
  const { isBack, problems } = yield* refundsOf(order.payment_id ?? "");
  const returns = yield* sql<ReturnRow>`SELECT things, amount, at, by FROM shop_returns
    WHERE order_id = ${id} ORDER BY at`;
  const money = (minorUnits: number) => wireMoney(minorUnits, order.currency);
  const { discount, delivery, tax } = costOf(lines);
  return {
    ...listed(order, lines, refunded(order)),
    language: order.language,
    phone: order.phone,
    address: presentAddress(order.address, order.name, (yield* staffReader).locale),
    accountId: order.account_id,
    lines: itemsIn(lines).map(({ price, value, note, ...line }) => ({
      id: line.id,
      product: line.product ?? "",
      variant: line.variant ?? "",
      title: line.title,
      options: line.options,
      sku: line.sku,
      note: note || null,
      quantity: line.quantity,
      returned: line.returned,
      left: line.quantity - line.returned,
      price: money(price),
      total: money(value),
    })),
    discount: order.code === null ? null : { code: order.code, amount: money(discount) },
    deliveryPrice: money(delivery.price),
    tax: tax === null ? null : money(tax),
    trackingUrl: order.tracking_url,
    toldAt: order.told_at,
    readyAt: order.collects ? order.packed_at : null,
    sentAt: order.sent_at,
    cancelledAt: order.cancelled_at,
    payment: order.payment_id ?? "",
    isBack,
    refundProblems: problems,
    canComeBack: canComeBack(order, lines),
    returns: returns.map(({ things, amount, at, by }) => ({
      at,
      by,
      things: readThings(things),
      amount: amount === null ? null : money(amount),
    })),
  };
});

export const showSlips = Effect.fn("shop.slips")(function* ({ orders }: StaffInput<"shop.slips">) {
  const { sql } = yield* Database;
  const wanted = sql`SELECT value FROM json_each(${JSON.stringify(orders)})`;
  const found = (yield* findOrders(sql`id IN (${wanted})`)).filter(isShown);
  const lines = yield* linesOf(found.map(({ id }) => id));
  const slips = new Map(
    found.map((order) => [
      order.id,
      {
        number: String(order.number),
        name: order.name ?? "",
        // It goes to the buyer.
        address: presentAddress(order.address, order.name, readerOf(order.language, {}).locale),
        delivery: costOf(lines.get(order.id) ?? []).delivery.title,
        language: order.language,
        paidAt: order.paid_at,
        things: stillTheirs(lines.get(order.id) ?? []).map(
          ({ title, options, quantity, sku, note }) => ({
            title,
            options,
            quantity,
            sku,
            note: note || null,
          }),
        ),
      },
    ]),
  );
  return orders.flatMap((id) => slips.get(id) ?? []);
});
