import { addressLines } from "@repo/addresses/world";
import { describeThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import {
  Call,
  type Cell,
  Database,
  inSteps,
  quarterOf,
  readerFor,
  rowsOf,
  staffRefusal,
  toCsv,
  checkDownload,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import type { StaffInput } from "../contract/staff.ts";
import { costOf, findOrders, itemsIn, LineRow, linesOf, statusOf } from "../orders/rows.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { receipts, receiptsOf } from "./lines.ts";

/** They are all in memory at once. */
const mostRows = 10_000;

/** The orders that were paid in a time, the oldest first, with what is in them and what went back. */
const paidIn = Effect.fnUntraced(function* ({ from, until }: StaffInput<"shop.export_orders">) {
  const { sql } = yield* Database;
  const orders = yield* findOrders(sql`paid_at >= ${from} AND paid_at < ${until}
    ORDER BY paid_at, id LIMIT ${mostRows + 1}`);
  if (orders.length > mostRows)
    return yield* staffRefusal("too_many", forStaff.said("export.tooMany", { most: mostRows }));
  const ids = orders.map(({ id }) => id);
  const lines = yield* linesOf(ids);
  const money = yield* receiptsOf(ids);
  return orders
    .flatMap(({ paid_at, ...order }) => (paid_at === null ? [] : [{ ...order, paid_at }]))
    .map((order) => ({ order, lines: lines.get(order.id) ?? [], ...money(order.id) }));
});

const mostThings = 50;
const readSalesTotals = rowsOf(
  Schema.Struct({
    orders: Schema.Int,
    total: Schema.Int,
    refunded: Schema.Int,
    delivery: Schema.Int,
  }),
);
const readSoldItems = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    title: LineRow.fields.title,
    options: LineRow.fields.options,
    quantity: Schema.Int,
    total: Schema.Int,
  }),
);

/** The orders that count for a time. */
const soldIn = (sql: SqlClient, from: number, until: number, currency: string) =>
  sql`currency = ${currency} AND paid_at >= ${from} AND paid_at < ${until} AND status <> 'cancelled'`;

/** The database adds them up, because a month can have more orders than fit into the memory. */
export const showSales = Effect.fn("shop.sales")(function* ({
  from,
  until,
  currency: requested,
}: StaffInput<"shop.sales">) {
  const { sql } = yield* Database;
  const currency = requested ?? (yield* shopOfSite).currency;
  const sold = soldIn(sql, from, until, currency);
  const [sums] = yield* readSalesTotals(sql`
    SELECT count(DISTINCT id) AS orders, coalesce(sum(amount), 0) AS total,
      coalesce(sum(lost), 0) AS refunded,
      (SELECT coalesce(sum(value), 0) FROM shop_order_lines
        WHERE kind = 'delivery' AND order_id IN (SELECT id FROM shop_orders WHERE ${sold})) AS delivery
    FROM (${receipts(sql, sold)})`);
  // SQLite takes the title and the options from the row with the latest time, because a thing may
  // have had another name before.
  const soldItems = yield* readSoldItems(sql`SELECT l.variant, l.title, l.options, max(o.paid_at),
      sum(l.quantity - l.cancelled - l.returned) AS quantity, sum(l.unbilled_value + l.sent_value) AS total
    FROM (SELECT id, paid_at FROM shop_orders WHERE ${sold}) o
      JOIN shop_order_lines l ON l.order_id = o.id AND l.kind = 'item'
    GROUP BY l.variant HAVING sum(l.quantity - l.cancelled - l.returned) > 0
    ORDER BY 5 DESC, 6 DESC LIMIT ${mostThings}`);
  return {
    orders: sums?.orders ?? 0,
    total: wireMoney(sums?.total ?? 0, currency),
    delivery: wireMoney(sums?.delivery ?? 0, currency),
    refunded: wireMoney(sums?.refunded ?? 0, currency),
    things: soldItems.map(({ total, ...item }) => ({ ...item, total: wireMoney(total, currency) })),
  };
});

const readSums = rowsOf(Schema.Struct({ at: Schema.Int, orders: Schema.Int, total: Schema.Int }));

export const showSalesOverTime = Effect.fn("shop.salesOverTime")(function* ({
  steps,
  until,
  currency: requested,
}: StaffInput<"shop.sales_over_time">) {
  const { sql } = yield* Database;
  const currency = requested ?? (yield* shopOfSite).currency;
  const [from = until] = steps;
  const sums = yield* readSums(sql`SELECT ${sql.literal(quarterOf("paid_at"))} AS at,
      count(DISTINCT id) AS orders, sum(amount) AS total
    FROM (${receipts(sql, soldIn(sql, from, until, currency))}) GROUP BY at`);
  return inSteps(steps, sums).map((some) => ({
    orders: some.reduce((sum, { orders }) => sum + orders, 0),
    total: wireMoney(
      some.reduce((sum, { total }) => sum + total, 0),
      currency,
    ),
  }));
});

const columns = [
  "number",
  "paidOn",
  "status",
  "name",
  "email",
  "phone",
  "address",
  "delivery",
  "things",
  "code",
  "subtotal",
  "discount",
  "deliveryPrice",
  "total",
  "tax",
  "refunded",
  "currency",
] as const;

export const exportOrders = Effect.fn("shop.exportOrders")(function* (
  time: StaffInput<"shop.export_orders">,
) {
  const { staff, release } = yield* Call;
  const language = staff?.language ?? "en";
  const say = forStaff.in(yield* readerFor(language));
  const day = new Intl.DateTimeFormat("en-CA", {
    dateStyle: "short",
    timeZone: release.definition.timeZone,
  });
  const rows = (yield* paidIn(time)).map(({ order, lines, paid, refunded }) => {
    const amount = (minorUnits: number) => wireMoney(minorUnits, order.currency);
    const { name, address } = order;
    const { subtotal, discount, delivery, tax } = costOf(lines);
    const cells: Record<(typeof columns)[number], Cell> = {
      number: order.number ?? "",
      paidOn: day.format(order.paid_at),
      status: say(`state.${statusOf(order)}`),
      name: name ?? "",
      email: order.email ?? "",
      phone: order.phone ?? "",
      address: address ? addressLines(address, language).join(", ") : "",
      delivery: delivery.title,
      things: itemsIn(lines).map(describeThing).join("; "),
      code: order.code ?? "",
      subtotal: amount(subtotal),
      discount: amount(discount),
      deliveryPrice: amount(delivery.price),
      total: amount(paid),
      tax: amount(tax ?? 0),
      refunded: amount(refunded),
      currency: order.currency,
    };
    return columns.map((column) => cells[column]);
  });
  yield* checkDownload(rows.length);
  return {
    name: `orders-${day.format(time.from)}-to-${day.format(time.until - 1)}.csv`,
    csv: toCsv([columns.map((column) => say(`export.${column}`)), ...rows]),
  };
});
