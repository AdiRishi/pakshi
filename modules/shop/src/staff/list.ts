import { chooseIn, inOrderOf, type MoneyTable, pageOfIds } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { checkPage, checkRows, Database, isOneOf, readPage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import type { Order } from "../contract/index.ts";
import {
  type ListedOrder,
  type orders as contract,
  type OrdersAsked,
  orderStatuses,
} from "../contract/orders.ts";
import { havingAll } from "../finding/terms.ts";
import { presentOrder } from "../orders/present.ts";
import { findOrders, linesOf } from "../orders/rows.ts";
import { orderTermsIn } from "../orders/terms.ts";
import { orderLine, refundedOf } from "./lines.ts";
import { missingOf } from "./missing.ts";

const isPaid = "status = 'placed' AND paid_at IS NOT NULL AND fulfilment_state";
/** What is true of the orders that staff call this, as `statusOf` says it of one. */
const conditions: Record<ListedOrder["status"], string> = {
  // Nobody has chosen a way to pay before that, and it is only a cart.
  started: "status = 'draft' AND payment_id IS NOT NULL",
  unpaid: "status = 'placed' AND paid_at IS NULL",
  to_send: `${isPaid} IN ('unsent', 'packed') AND collects = 0`,
  to_collect: `${isPaid} = 'unsent' AND collects = 1`,
  ready: `${isPaid} = 'packed' AND collects = 1`,
  sent: `${isPaid} = 'sent'`,
  collected: `${isPaid} = 'delivered'`,
  cancelled: "status = 'cancelled'",
};
export const hasStatus = (sql: SqlClient, ...statuses: readonly ListedOrder["status"][]) =>
  sql<object>`${sql.or(statuses.map((status) => sql`(${sql.literal(conditions[status])})`))}`;

type Show = (typeof OrdersAsked.Type)["show"];
/**
 * What is true of the orders in each view. For the first three, SQLite looks into the small index of what
 * is still here, because it reads the same words there. The plus signs keep it from sorting all that was
 * ever sent, where the index by time has the newest at once.
 */
const stillHere = "fulfilment_state IN ('unsent', 'packed')";
const views: Record<Show, string> = {
  to_send: `${stillHere} AND ${conditions.to_send}`,
  to_collect: `${stillHere} AND status = 'placed' AND paid_at IS NOT NULL AND collects = 1`,
  unpaid: `${stillHere} AND ((${conditions.started}) OR (${conditions.unpaid}))`,
  sent: "+status = 'placed' AND +fulfilment_state IN ('sent', 'delivered')",
  all: "(+status <> 'draft' OR payment_id IS NOT NULL)",
};
const isQueue = (show: Show) => show === "to_send" || show === "to_collect";

const at = "coalesce(placed_at, updated_at)";
const ordersTable: MoneyTable = {
  name: "shop_orders",
  amount: "(SELECT sum(l.value) FROM shop_order_lines l WHERE l.order_id = shop_orders.id)",
  latest: at,
  createdAt: at,
  filters: {
    at: { field: { kind: "datetime" }, value: at },
    status: {
      field: { kind: "select", options: orderStatuses },
      value: `CASE ${orderStatuses.map((one) => `WHEN ${conditions[one]} THEN '${one}'`).join(" ")} END`,
    },
    country: { field: { kind: "text" }, value: "country" },
  },
};

/** All of them, for whoever chooses many. */
export const chooseOrders = Effect.fnUntraced(function* (asked: typeof OrdersAsked.Type) {
  const { sql } = yield* Database;
  const { where } = yield* havingAll(orderTermsIn(asked.search ?? ""), {
    rows: sql`shop_order_terms WHERE 1`,
    owner: sql`order_id`,
    of: sql`shop_orders.id`,
  });
  const wanted = sql`${sql.literal(views[asked.show])} AND ${where}`;
  return yield* chooseIn(ordersTable, wanted, asked, isQueue(asked.show) ? "asc" : "desc");
});

export const listOrders = Effect.fn("orders.list")(function* (
  asked: InputOf<typeof contract, "list">,
) {
  const { sql } = yield* Database;
  const { search, show, where = {} } = asked;
  const chosen = yield* chooseOrders(asked);
  const { ids, nextCursor, total, seen } = yield* pageOfIds(chosen, [show, search, where], asked);
  const orders = inOrderOf(ids, yield* findOrders(isOneOf(sql, "id", ids)));
  const lines = yield* linesOf(ids);
  const refunded = yield* refundedOf(orders);
  const missing = yield* missingOf(ids);
  return {
    items: orders.map((one) => orderLine(one, lines.get(one.id) ?? [], refunded(one), missing)),
    nextCursor,
    total,
    seen,
  };
});

const mostCounted = 100;
const checkCounts = checkRows(Schema.Struct({ toSend: Schema.Int, toCollect: Schema.Int }));

export const countWaiting = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const count = (show: Show) => sql`(SELECT count(*) FROM (SELECT 1 FROM shop_orders
    WHERE ${sql.literal(views[show])} LIMIT ${mostCounted}))`;
  const [counts] = yield* checkCounts(
    yield* sql<object>`SELECT ${count("to_send")} AS "toSend",
      ${count("to_collect")} AS "toCollect"`,
  );
  return counts ?? { toSend: 0, toCollect: 0 };
});

const statesOf: Record<Order["status"], readonly ListedOrder["status"][]> = {
  unpaid: ["unpaid"],
  paid: ["to_send", "to_collect", "ready"],
  sent: ["sent"],
  collected: ["collected"],
  cancelled: ["cancelled"],
};
const checkIds = checkRows(Schema.Struct({ id: Schema.String }));

/** For the site's code. A cart whose buyer never paid isn't there for it. */
export const allOrders = Effect.fn("orders.all")(function* ({
  status,
  ...asked
}: InputOf<typeof contract, "all">) {
  const { sql } = yield* Database;
  const states = status === null ? sql`1` : hasStatus(sql, ...statesOf[status]);
  const [text, values] = sql`status <> 'draft' AND (${states})`.compile();
  const page = yield* readPage({
    ...(yield* checkPage(asked)),
    columns: "id",
    from: "shop_orders",
    where: { text, values },
    order: [
      { value: "coalesce(placed_at, updated_at)", is: "number", direction: "desc" },
      { value: "id", is: "text", direction: "desc" },
    ],
    list: ["shop_orders", status],
  });
  const ids = (yield* checkIds(page.rows)).map(({ id }) => id);
  const orders = inOrderOf(ids, yield* findOrders(isOneOf(sql, "id", ids)));
  const lines = yield* linesOf(ids);
  return {
    items: orders.map((one) => presentOrder(one, lines.get(one.id) ?? [])),
    nextCursor: page.nextCursor,
    total: page.total,
  };
});
