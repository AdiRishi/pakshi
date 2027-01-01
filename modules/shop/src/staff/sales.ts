import { addressLines } from "@repo/addresses/world";
import { moneyOf } from "@repo/definition/numbers/server";
import { dayOf } from "@repo/definition/time";
import { describeThing } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { issuedAmounts } from "@repo/invoices/runtime";
import {
  Call,
  type Cell,
  Database,
  readerFor,
  rowsOf,
  staffRefusal,
  toCsv,
  checkDownload,
  checkPerson,
  isOneOf,
  mayDo,
  rightsBehind,
  Refusal,
} from "@repo/module/runtime";
import { orderMovements, orderSettlements, payoutState } from "@repo/payments";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { SalesInput } from "../contract/staff/sales.ts";
import { costOf, findOrders, itemsIn, LineRow, linesOf, statusOf } from "../orders/rows.ts";
import { salesActivity, testPurchase } from "../orders/sales.ts";
import { shopOfSite } from "../site.ts";
import { forStaff } from "../texts/staff/index.ts";
import { orderAccess } from "./lines.ts";

/**
 * What an exchanged line still counts for. The part of the pieces that are gone is rounded half up, and
 * the rest stays. SQLite makes a fraction of a product that is too large, so it divides before it
 * multiplies. Then no step is larger than the value of the line, or than the square of its quantity.
 */
const leftOfExchange = `l.exchange_value
  - l.exchange_value / l.quantity * (l.cancelled + l.returned)
  - (l.exchange_value % l.quantity * (l.cancelled + l.returned) + l.quantity / 2) / l.quantity`;

const mostRows = 10_000;
const mostThings = 50;
const recent = 10;

const reportFor = Effect.fnUntraced(function* ({
  from,
  until,
  currency: requested,
  customer,
  order,
}: SalesInput<"sales">) {
  yield* checkPerson("payments.read");
  const { sql } = yield* Database;
  const currency = requested ?? (yield* shopOfSite).currency;
  const staff = yield* rightsBehind;
  const details = !staff || mayDo(staff, "orders.read");
  const contacts = details && (yield* orderAccess).contacts;
  if (customer && !contacts) yield* checkPerson(["orders.read", "people.read"]);
  if (order) yield* checkPerson("orders.read");
  const where = sql.and([
    sql`shop_orders.currency = ${currency} AND shop_orders.number IS NOT NULL`,
    sql`NOT ${sql.literal(testPurchase)}`,
    ...(customer ? [sql`shop_orders.person_id = ${customer}`] : []),
    ...(order ? [sql`shop_orders.id = ${order}`] : []),
  ]);
  const ids =
    customer || order ? sql`SELECT shop_orders.id FROM shop_orders WHERE ${where}` : undefined;
  const movements = orderMovements(sql, from, until, ids);
  // The date of a credit note can differ from both the inspection and the bank refund.
  const activity = sql`SELECT e.*, shop_orders.number AS sequence FROM (
      SELECT id, at, kind, amount, 0 AS tax, NULL AS number FROM (${salesActivity(sql, movements)})
      UNION ALL
      SELECT source_id, issued_at, kind, gross, gross-net, number FROM (${sql.literal(issuedAmounts)})
        WHERE source='shop' AND currency=${currency} AND issued_at >= ${from} AND issued_at < ${until}
      UNION ALL
      SELECT r.order_id, r.at, 'goodwill', u.amount, 0, NULL
        FROM shop_refunds r JOIN shop_refund_parts p ON p.refund=r.id
          JOIN shop_funding_uses u ON u.request=p.request
        WHERE r.inspection IS NULL AND u.inherited IS NULL AND u.invoice_line IS NOT NULL
          AND r.at >= ${from} AND r.at < ${until}
    ) e JOIN shop_orders ON shop_orders.id = e.id WHERE ${where}`;
  return { sql, currency, activity, movements, where, contacts, details, from, until };
});
type Report = Effect.Success<ReturnType<typeof reportFor>>;

const totals = `count(DISTINCT iif(kind='payment',id,NULL)) AS orders,
  coalesce(sum(iif(kind='payment',amount,0)),0) AS total,
  coalesce(sum(iif(kind='pending',amount,0)),0) AS pending,
  coalesce(sum(iif(kind='refund',amount,0)),0) AS refunded,
  coalesce(sum(iif(kind='dispute',amount,0)),0) AS disputed,
  coalesce(sum(iif(kind='invoice',amount,0)),0) AS invoiced,
  coalesce(sum(iif(kind='credit_note',amount,0)),0) AS credited,
  coalesce(sum(iif(kind='credit_note',-tax,tax)),0) AS tax,
  coalesce(sum(iif(kind='goodwill',amount,0)),0) AS goodwill`;
const Totals = Schema.Struct({
  orders: Schema.Int,
  total: Schema.Int,
  pending: Schema.Int,
  refunded: Schema.Int,
  disputed: Schema.Int,
  invoiced: Schema.Int,
  credited: Schema.Int,
  tax: Schema.Int,
  goodwill: Schema.Int,
});
const readTotals = Schema.decodeUnknownEffect(Schema.Tuple([Totals]));
const readSteps = rowsOf(Totals);
const readOrders = rowsOf(
  Schema.Struct({
    ...Totals.fields,
    id: Schema.String,
    credits: Schema.fromJsonString(Schema.Array(Schema.String)),
  }),
);

function amounts(row: typeof Totals.Type, currency: string) {
  const money = (value: number) => wireMoney(value, currency);
  return {
    total: money(row.total),
    refunded: money(row.refunded),
    pending: money(row.pending),
    disputed: money(row.disputed),
    retained: moneyOf(row.total, currency).minus(
      moneyOf(row.refunded, currency),
      moneyOf(row.disputed, currency),
    ).wire,
    invoiced: money(row.invoiced),
    credited: money(row.credited),
    tax: money(row.tax),
    goodwill: money(row.goodwill),
  };
}

const ordersIn = Effect.fnUntraced(function* ({ sql, activity, currency }: Report, limit: number) {
  const sort = limit === mostRows ? sql`sequence` : sql`max(at) DESC,id`;
  const rows = yield* readOrders(sql`
    SELECT id, ${sql.literal(totals)}, json_group_array(number) FILTER (WHERE kind='credit_note') AS credits
    FROM (${activity}) GROUP BY id ORDER BY ${sort} LIMIT ${limit + 1}`);
  if (limit === mostRows) {
    if (rows.length > limit)
      return yield* staffRefusal("too_many", forStaff.said("export.tooMany", { most: limit }));
    yield* checkDownload(rows.length);
  }
  const orders = yield* findOrders(
    isOneOf(
      sql,
      "id",
      rows.slice(0, limit).map(({ id }) => id),
    ),
  );
  const byId = new Map(orders.map((order) => [order.id, order]));
  return rows.flatMap((row) => {
    const order = byId.get(row.id);
    return order && order.reference !== null
      ? [{ order, number: order.reference, credits: row.credits, ...amounts(row, currency) }]
      : [];
  });
});

const readSoldItems = rowsOf(
  Schema.Struct({
    variant: Schema.String,
    title: LineRow.fields.title,
    options: LineRow.fields.options,
    quantity: Schema.Int,
    total: Schema.Int,
  }),
);
const readDelivery = rowsOf(Schema.Struct({ delivery: Schema.Int }));
const readPayouts = rowsOf(
  Schema.Struct({
    id: Schema.String,
    reference: Schema.String,
    at: Schema.Int,
    currency: Schema.String,
    failedAt: Schema.NullOr(Schema.Int),
    checked: Schema.NullOr(Schema.Literals(["arrived", "missing"])),
    received: Schema.Int,
    fees: Schema.Int,
  }),
);

export const showSales = Effect.fn("shop.sales")(function* (input: SalesInput<"sales">) {
  const report = yield* reportFor(input);
  const { sql, activity, movements, currency, from, until, where, contacts, details } = report;
  const [sum] = yield* Effect.orDie(
    readTotals(yield* sql`SELECT ${sql.literal(totals)} FROM (${activity})`),
  );
  // Group products on the date the order was paid in full, once even for split payments.
  const sold = sql`SELECT id, paid_at FROM shop_orders
    WHERE ${where} AND paid_at >= ${from} AND paid_at < ${until} AND status <> 'cancelled'
      AND id IN (SELECT id FROM (${movements}) WHERE kind='payment')`;
  const [delivery] =
    yield* readDelivery(sql`SELECT coalesce(sum(value),0) AS delivery FROM shop_order_lines
    WHERE kind = 'delivery' AND order_id IN (SELECT id FROM (${sold}))`);
  const items = yield* readSoldItems(sql`SELECT l.variant, l.title, l.options, max(o.paid_at),
      sum(l.quantity - l.cancelled - l.returned) AS quantity,
      sum(CASE WHEN l.exchange_value IS NULL THEN l.unbilled_value + l.sent_value
        ELSE ${sql.literal(leftOfExchange)} END) AS total
    FROM (${sold}) o JOIN shop_order_lines l ON l.order_id = o.id AND l.kind = 'item'
    GROUP BY l.variant HAVING sum(l.quantity - l.cancelled - l.returned) > 0
    ORDER BY 5 DESC, 6 DESC, l.variant LIMIT ${mostThings}`);
  const payouts =
    yield* readPayouts(sql`SELECT b.id, b.reference, b.paid_out_at AS at, b.failedAt, b.checked,
      b.currency, sum(b.amount-b.fee) AS received, sum(b.fee) AS fees
    FROM (${orderSettlements(sql, from, until)}) b JOIN shop_orders ON shop_orders.id=b.goods
    WHERE ${where} GROUP BY b.id, b.currency ORDER BY at DESC,b.id LIMIT ${recent}`);
  const latest = details ? yield* ordersIn(report, recent) : [];
  return {
    orders: sum.orders,
    ...amounts(sum, currency),
    delivery: wireMoney(delivery?.delivery ?? 0, currency),
    things: items.map(({ total, ...item }) => ({ ...item, total: wireMoney(total, currency) })),
    recent: latest.map(({ order, ...row }) => ({
      ...row,
      id: order.id,
      customer: contacts ? order.person_id : null,
      name: contacts ? order.name : null,
    })),
    payouts: payouts.map((row) => ({
      id: row.id,
      reference: row.reference,
      at: row.at,
      state: payoutState(row),
      received: wireMoney(row.received, row.currency),
      fees: wireMoney(row.fees, row.currency),
    })),
  };
});

export const showSalesOverTime = Effect.fn("shop.salesOverTime")(function* (
  input: SalesInput<"sales_over_time">,
) {
  const { steps, until } = input;
  const [from = until] = steps;
  if (steps.some((at, index) => at >= (steps[index + 1] ?? until)))
    return yield* new Refusal({
      code: "invalid",
      message: "Use ascending intervals ending before until.",
    });
  const { sql, currency, activity } = yield* reportFor({ ...input, from });
  // A marker at each boundary puts simultaneous receipts in the new period. The markers
  // also keep empty days, without scanning the full set of receipts once per day.
  const rows = yield* readSteps(sql`WITH events AS (
      SELECT at,id,kind,amount,tax,NULL AS marker FROM (${activity})
      UNION ALL
      SELECT value,NULL,NULL,0,0,key FROM json_each(${JSON.stringify(steps)})
    ), grouped AS (
      SELECT *, max(marker) OVER (ORDER BY at) AS step FROM events
    )
    SELECT ${sql.literal(totals)} FROM grouped GROUP BY step ORDER BY step`);
  return rows.map((row) => ({ orders: row.orders, ...amounts(row, currency) }));
});

const moneyColumns = [
  "total",
  "refunded",
  "pending",
  "disputed",
  "retained",
  "invoiced",
  "credited",
  "tax",
  "goodwill",
] as const;
const orderColumns = [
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
  "orderTotal",
  ...moneyColumns,
  "credits",
  "currency",
] as const;
const salesColumns = ["start", "orders", ...moneyColumns, "currency"] as const;

const download = Effect.fnUntraced(function* (from: number, until: number) {
  const { staff, release } = yield* Call;
  const language = staff?.language ?? "en";
  const say = forStaff.in(yield* readerFor(language));
  const day = (time: number) => dayOf(time, release.definition.timeZone);
  return {
    language,
    say,
    day,
    file: (
      name: string,
      columns: readonly ((typeof orderColumns)[number] | (typeof salesColumns)[number])[],
      rows: readonly Cell[][],
    ) => ({
      name: `${name}-${day(from)}-to-${day(until - 1)}.csv`,
      csv: toCsv([columns.map((column) => say(`export.${column}`)), ...rows]),
    }),
  };
});

export const exportOrders = Effect.fn("shop.exportOrders")(function* (
  input: SalesInput<"export_orders">,
) {
  yield* checkPerson("orders.read");
  const report = yield* reportFor(input);
  const { currency, contacts } = report;
  const { language, say, day, file } = yield* download(input.from, input.until);
  const orders = yield* ordersIn(report, mostRows);
  const items = yield* linesOf(orders.map(({ order }) => order.id));
  const money = (value: number) => wireMoney(value, currency);
  const rows = orders.map(({ order, credits, ...activity }) => {
    const lines = items.get(order.id) ?? [];
    const { subtotal, discount, delivery, total } = costOf(lines);
    const cells: Record<(typeof orderColumns)[number], Cell> = {
      ...activity,
      paidOn: order.paid_at === null ? "" : day(order.paid_at),
      status: say(`state.${statusOf(order)}`),
      name: contacts ? (order.name ?? "") : "",
      email: contacts ? (order.email ?? "") : "",
      phone: contacts ? (order.phone ?? "") : "",
      address: contacts && order.address ? addressLines(order.address, language).join(", ") : "",
      delivery: delivery.title,
      things: itemsIn(lines).map(describeThing).join("; "),
      code: order.code ?? "",
      subtotal: money(subtotal),
      discount: money(discount),
      deliveryPrice: money(delivery.price),
      orderTotal: money(total),
      credits: credits.join("; "),
      currency,
    };
    return orderColumns.map((column) => cells[column]);
  });
  return file("orders", orderColumns, rows);
});

export const exportSales = Effect.fn("shop.exportSales")(function* (
  input: SalesInput<"export_sales">,
) {
  const { steps, until } = input;
  const { day, file } = yield* download(steps[0] ?? until, until);
  const periods = yield* showSalesOverTime(input);
  const rows = periods.map((period, index) => {
    const cells = {
      ...period,
      start: day(steps[index] ?? until),
      currency: period.total.$money[1],
    };
    return salesColumns.map((column) => cells[column]);
  });
  return file("sales", salesColumns, rows);
});
