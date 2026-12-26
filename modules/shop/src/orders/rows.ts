import type { Place } from "@repo/addresses";
import { PlaceSchema } from "@repo/addresses/schema";
import { addressLines } from "@repo/addresses/world";
import { taxTotal } from "@repo/invoices/rules";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { OptionsText } from "../catalogue/options.ts";
import type { Order } from "../contract/index.ts";
import type { ListedOrder } from "../contract/staff.ts";
import type { Pool } from "../rules/books.ts";
import { parcelStates } from "../rules/order.ts";

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);

const AddressText = Schema.fromJsonString(PlaceSchema);
export const writeAddress = Schema.encodeSync(AddressText);

/** An address with the lines of a parcel, for somebody who writes countries as `locale` does. */
export const presentAddress = (place: Place | null, name: string | null, locale: string) =>
  place && { ...place, lines: addressLines({ ...place, name: name ?? "" }, locale) };

const Taxes = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      ppm: Schema.Int,
      of: Schema.Int,
      base: Schema.Int,
      amount: Schema.Int,
    }),
  ),
);
export const writeTaxes = Schema.encodeSync(Taxes);

export const OrderRow = Schema.Struct({
  id: Schema.String,
  secret: Schema.String,
  /** `null` in a draft. */
  number: Schema.NullOr(Schema.Int),
  status: Schema.Literals(["draft", "placed", "cancelled"]),
  account_id: Text,
  guest: Text,
  language: Schema.String,
  /** Whether the site named no language, so that the page has that of whoever reads it. */
  follows_browser: Schema.BooleanFromBit,
  return_to: Schema.String,
  came_from: Schema.String,
  email: Text,
  name: Text,
  phone: Text,
  address: Schema.NullOr(AddressText),
  /** Where it goes, also while the buyer still looks at the prices. */
  country: Text,
  delivery_id: Text,
  collects: Schema.BooleanFromBit,
  currency: Schema.String,
  code: Text,
  total: Schema.Int,
  net_paid: Schema.Int,
  fulfilment_state: Schema.Literals(["unsent", "sent", "delivered"]),
  payment_id: Text,
  held_until: Time,
  pay_until: Time,
  told_at: Time,
  updated_at: Schema.Int,
  placed_at: Time,
  paid_at: Time,
  cancelled_at: Time,
  // Of its parcel.
  parcel: Schema.NullOr(Schema.Literals(parcelStates)),
  tracking_url: Text,
  packed_at: Time,
  sent_at: Time,
});
export type OrderRow = typeof OrderRow.Type;

export const LineRow = Schema.Struct({
  id: Schema.String,
  order_id: Schema.String,
  position: Schema.Int,
  kind: Schema.Literals(["item", "delivery"]),
  product: Text,
  variant: Text,
  title: Schema.String,
  options: OptionsText,
  sku: Text,
  note: Schema.String,
  quantity: Schema.Int,
  price: Schema.Int,
  amount: Schema.Int,
  discount: Schema.Int,
  value: Schema.Int,
  taxes: Taxes,
  unbilled_value: Schema.Int,
  unbilled_taxes: Taxes,
  cancelled: Schema.Int,
  returned: Schema.Int,
});
export type LineRow = typeof LineRow.Type;

/** What is left of a line. */
export const poolOf = (line: LineRow): Pool => ({
  units: line.quantity - line.cancelled - line.returned,
  value: line.unbilled_value,
  taxes: line.unbilled_taxes,
});

export const itemsIn = (lines: readonly LineRow[]) => lines.filter(({ kind }) => kind === "item");

/** What an order cost when it was placed. What came back since is in it too. */
export function costOf(lines: readonly LineRow[]) {
  const sum = (of: (line: LineRow) => number, some: readonly LineRow[] = lines) =>
    some.reduce((all, line) => all + of(line), 0);
  const items = itemsIn(lines);
  const delivery = lines.find(({ kind }) => kind === "delivery");
  const taxes = lines.flatMap((line) => line.taxes);
  return {
    subtotal: sum(({ amount }) => amount, items),
    discount: sum(({ discount }) => discount, items),
    delivery: { title: delivery?.title ?? "", price: delivery?.value ?? 0 },
    total: sum(({ value }) => value),
    tax: taxes.length ? taxTotal(taxes) : null,
  };
}

const decodeOrders = Schema.decodeUnknownEffect(Schema.Array(OrderRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));

/**
 * How the site and staff call the state of an order, or `null` for one that they don't see: a draft, and
 * one that still waits for its money before it was sent.
 */
export function statusOf({
  status,
  paid_at: paidAt,
  parcel,
  collects,
}: OrderRow): ListedOrder["status"] | null {
  if (status === "draft" || (status === "placed" && paidAt === null)) return null;
  if (status === "cancelled") return paidAt === null ? null : "cancelled";
  if (parcel === "sent") return "sent";
  if (parcel === "delivered") return "collected";
  return parcel === "packed" && collects ? "ready" : "paid";
}
/** The site sees one that is packed as paid. */
export const siteStatusOf = (order: OrderRow): Order["status"] | null => {
  const status = statusOf(order);
  return status === "ready" ? "paid" : status;
};

/** What follows WHERE, with ORDER BY and LIMIT. */
export const findOrders = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const parcel = (column: string) =>
    sql`(SELECT p.${sql(column)} FROM shop_parcels p WHERE p.order_id = shop_orders.id)`;
  const rows = yield* sql<object>`SELECT *, ${parcel("state")} AS parcel,
      ${parcel("tracking_url")} AS tracking_url, ${parcel("packed_at")} AS packed_at,
      ${parcel("sent_at")} AS sent_at
    FROM shop_orders WHERE ${where}`;
  return yield* Effect.orDie(decodeOrders(rows));
});

export const orderById = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [order] = yield* findOrders(sql`id = ${id}`);
  return order ?? null;
});

/** The lines of some orders, by the ID of the order. */
export const linesOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT l.* FROM json_each(${JSON.stringify(orders)}) wanted
    JOIN shop_order_lines l ON l.order_id = wanted.value ORDER BY l.order_id, l.position`;
  return Map.groupBy(yield* Effect.orDie(decodeLines(rows)), (line) => line.order_id);
});

/** What a buyer still has of the things in an order, or waits for. */
export const stillTheirs = (lines: readonly LineRow[]): readonly LineRow[] =>
  itemsIn(lines)
    .map((line) => ({ ...line, quantity: line.quantity - line.returned }))
    .filter(({ quantity }) => quantity > 0);
