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
import { sumLost } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import { readOptions } from "../catalogue/options.ts";
import type { StaffInput } from "../contract/staff.ts";
import { costOf, findOrders, itemsIn, linesOf, statusOf } from "../orders/rows.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { refundedOf } from "./lines.ts";

/** They are all in memory at once. */
const mostRows = 10_000;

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

/** The orders that were paid in a time, the oldest first, with what is in them and what went back. */
const paidIn = Effect.fnUntraced(function* ({ from, until }: StaffInput<"shop.export_orders">) {
  const { sql } = yield* Database;
  const orders = yield* findOrders(sql`paid_at >= ${from} AND paid_at < ${until}
    ORDER BY paid_at, id LIMIT ${mostRows + 1}`);
  if (orders.length > mostRows)
    return yield* staffRefusal("too_many", forStaff.said("export.tooMany", { most: mostRows }));
  const lines = yield* linesOf(orders.map(({ id }) => id));
  const refunded = yield* refundedOf(orders);
  return orders
    .flatMap(({ paid_at, ...order }) => (paid_at === null ? [] : [{ ...order, paid_at }]))
    .map((order) => ({ order, lines: lines.get(order.id) ?? [], refunded: refunded(order) }));
});

const mostThings = 50;

/** The orders that count for a time. */
const soldIn = (sql: SqlClient, from: number, until: number) =>
  sql`paid_at >= ${from} AND paid_at < ${until} AND status <> 'cancelled'`;

/** The database adds them up, because a month can have more orders than fit into the memory. */
export const showSales = Effect.fn("shop.sales")(function* ({
  from,
  until,
}: StaffInput<"shop.sales">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const sold = soldIn(sql, from, until);
  const [sums] = yield* sql<{ orders: number; total: number; delivery: number }>`
    SELECT count(DISTINCT l.order_id) AS orders, coalesce(sum(l.value), 0) AS total,
      coalesce(sum(iif(l.kind = 'delivery', l.value, 0)), 0) AS delivery
    FROM (SELECT id FROM shop_orders WHERE ${sold}) o
      JOIN shop_order_lines l ON l.order_id = o.id`;
  const refunded = yield* sumLost(sql`SELECT payment_id FROM shop_orders WHERE ${sold}`);
  // SQLite takes the title and the options from the row with the latest time, because a thing may
  // have had another name before.
  const things = yield* sql<{
    variant: string;
    title: string;
    options: string;
    quantity: number;
    total: number;
  }>`SELECT l.variant, l.title, l.options, max(o.paid_at),
      sum(l.quantity - l.cancelled - l.returned) AS quantity, sum(l.unbilled_value + l.sent_value) AS total
    FROM (SELECT id, paid_at FROM shop_orders WHERE ${sold}) o
      JOIN shop_order_lines l ON l.order_id = o.id AND l.kind = 'item'
    GROUP BY l.variant HAVING sum(l.quantity - l.cancelled - l.returned) > 0
    ORDER BY 5 DESC, 6 DESC LIMIT ${mostThings}`;
  return {
    orders: sums?.orders ?? 0,
    total: wireMoney(sums?.total ?? 0, currency),
    delivery: wireMoney(sums?.delivery ?? 0, currency),
    refunded: wireMoney(refunded, currency),
    things: things.map(({ variant, title, options, quantity, total }) => ({
      variant,
      title,
      options: readOptions(options),
      quantity,
      total: wireMoney(total, currency),
    })),
  };
});

const readSums = rowsOf(Schema.Struct({ at: Schema.Int, orders: Schema.Int, total: Schema.Int }));

export const showSalesOverTime = Effect.fn("shop.salesOverTime")(function* ({
  steps,
  until,
}: StaffInput<"shop.sales_over_time">) {
  const { sql } = yield* Database;
  const { currency } = yield* shopOfSite;
  const [from = until] = steps;
  const sums = yield* readSums(sql`SELECT o.at, count(DISTINCT o.id) AS orders,
      coalesce(sum(l.value), 0) AS total
    FROM (SELECT id, ${sql.literal(quarterOf("paid_at"))} AS at FROM shop_orders
      WHERE ${soldIn(sql, from, until)}) o
      JOIN shop_order_lines l ON l.order_id = o.id
    GROUP BY o.at`);
  return inSteps(steps, sums).map((some) => ({
    orders: some.reduce((sum, { orders }) => sum + orders, 0),
    total: wireMoney(
      some.reduce((sum, { total }) => sum + total, 0),
      currency,
    ),
  }));
});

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
  const rows = (yield* paidIn(time)).map(({ order, lines, refunded }): readonly Cell[] => {
    const amount = (minorUnits: number) => wireMoney(minorUnits, order.currency);
    const { name, address } = order;
    const { subtotal, discount, delivery, total, tax } = costOf(lines);
    return [
      order.number ?? "",
      day.format(order.paid_at),
      say(`state.${statusOf(order)}`),
      name ?? "",
      order.email ?? "",
      order.phone ?? "",
      address ? addressLines(address, language).join(", ") : "",
      delivery.title,
      itemsIn(lines).map(describeThing).join("; "),
      order.code ?? "",
      amount(subtotal),
      amount(discount),
      amount(delivery.price),
      amount(total),
      amount(tax ?? 0),
      amount(refunded),
      order.currency,
    ];
  });
  yield* checkDownload(rows.length);
  return {
    name: `orders-${day.format(time.from)}-to-${day.format(time.until - 1)}.csv`,
    csv: toCsv([columns.map((column) => say(`export.${column}`)), ...rows]),
  };
});
