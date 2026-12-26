import type { Place } from "@repo/addresses";
import { PlaceSchema } from "@repo/addresses/schema";
import { addressLines } from "@repo/addresses/world";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { OptionsText } from "../catalogue/options.ts";
import type { Order } from "../contract/index.ts";

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);

const AddressText = Schema.fromJsonString(PlaceSchema);
export const writeAddress = Schema.encodeSync(AddressText);

/** An address with the lines of a parcel, for somebody who writes countries as `locale` does. */
export const presentAddress = (place: Place | null, name: string | null, locale: string) =>
  place && { ...place, lines: addressLines({ ...place, name: name ?? "" }, locale) };

export const OrderRow = Schema.Struct({
  id: Schema.String,
  secret: Schema.String,
  number: Schema.NullOr(Schema.Int),
  state: Schema.Literals([
    "open",
    "processing",
    "paid",
    "sent",
    "collected",
    "cancelled",
    "closed",
  ]),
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
  delivery_name: Text,
  collects: Schema.BooleanFromBit,
  currency: Schema.String,
  subtotal: Schema.Int,
  code: Text,
  discount: Schema.Int,
  delivery: Schema.Int,
  total: Schema.Int,
  tax: Schema.NullOr(Schema.Int),
  payment_id: Text,
  pays_until: Time,
  tracking_url: Text,
  told_at: Time,
  updated_at: Schema.Int,
  paid_at: Time,
  ready_at: Time,
  sent_at: Time,
  cancelled_at: Time,
});
export type OrderRow = typeof OrderRow.Type;

export const LineRow = Schema.Struct({
  id: Schema.String,
  order_id: Schema.String,
  position: Schema.Int,
  product: Schema.String,
  variant: Schema.String,
  title: Schema.String,
  options: OptionsText,
  sku: Text,
  note: Schema.String,
  quantity: Schema.Int,
  price: Schema.Int,
  total: Schema.Int,
  returned: Schema.Int,
});
export type LineRow = typeof LineRow.Type;

const decodeOrders = Schema.decodeUnknownEffect(Schema.Array(OrderRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));

export type PlacedOrder = OrderRow & { readonly state: Order["status"] };

/** Orders with this state are there for the site and for staff. */
export const isPlaced = (order: OrderRow): order is PlacedOrder =>
  order.state === "paid" ||
  order.state === "sent" ||
  order.state === "collected" ||
  order.state === "cancelled";

/** What follows WHERE, with ORDER BY and LIMIT. */
export const findOrders = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT * FROM shop_orders WHERE ${where}`;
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

/** What a buyer still has of an order, or waits for. */
export const stillTheirs = (lines: readonly LineRow[]): readonly LineRow[] =>
  lines
    .map((line) => ({ ...line, quantity: line.quantity - line.returned }))
    .filter(({ quantity }) => quantity > 0);
