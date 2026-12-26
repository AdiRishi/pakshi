import type { Place } from "@repo/addresses";
import type { Said } from "@repo/definition/texts";
import { Database, hash, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { bookingStates, Box, Boxes, SaidByCourier, Sender } from "../contract/couriers.ts";
import { ParcelItems } from "../contract/orders.ts";
import type { OrderRow } from "../orders/rows.ts";

const Text = Schema.NullOr(Schema.String);

const Offers = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      service: Schema.String,
      price: Schema.Struct({ minorUnits: Schema.Int, currency: Schema.String }),
      days: Schema.NullOr(Schema.Finite),
    }),
  ),
);
export const writeOffers = Schema.encodeSync(Offers);
const BoxText = Schema.fromJsonString(Box);
export const writeBox = Schema.encodeSync(BoxText);

const Items = Schema.fromJsonString(ParcelItems);
export const writeItems = Schema.encodeSync(Items);
const SaidText = Schema.fromJsonString(SaidByCourier);
export const writeSaid = Schema.encodeSync(SaidText);

const BookingRow = Schema.Struct({
  id: Schema.String,
  order_id: Schema.String,
  courier: Schema.String,
  /** `offered` until staff have chosen one of `offers`. */
  state: Schema.Literals(["offered", ...bookingStates]),
  offers: Offers,
  offer: Text,
  service: Text,
  price: Schema.NullOr(Schema.Int),
  currency: Text,
  reference: Text,
  tracking: Text,
  tracking_url: Text,
  because: Text,
  /** What the courier last said about the parcel, and when that happened. */
  said: Schema.NullOr(SaidText),
  items: Schema.NullOr(Items),
  address: Schema.String,
  box: BoxText,
  at: Schema.Int,
  /** The number of the parcel that left with it. */
  parcel: Schema.NullOr(Schema.Int),
});
export type BookingRow = typeof BookingRow.Type;
const readBookings = rowsOf(BookingRow);

/** What follows WHERE, the latest first. */
export const findBookings = Effect.fnUntraced(function* (where: Statement<object>) {
  const { sql } = yield* Database;
  return yield* readBookings(
    sql`SELECT b.* FROM shop_bookings b WHERE ${where} ORDER BY b.at DESC, b.id`,
  );
});

export const bookingById = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return (yield* findBookings(sql`b.id = ${id}`))[0] ?? null;
});

/** Whether a label waits for its parcel, or may be about to. */
export const isWaiting = ({ state, parcel }: BookingRow) =>
  parcel === null && (state === "asked" || state === "booked");

/** Tells one address of an order from the next, without keeping another copy of it. */
export const markOf = ({ name, phone, address }: Pick<OrderRow, "name" | "phone" | "address">) => {
  const { line1, line2, city, region, postcode, country }: Place = address ?? nowhere;
  return hash(name ?? "", phone ?? "", line1, line2, city, region, postcode, country);
};
const nowhere: Place = { line1: "", line2: "", city: "", region: "", postcode: "", country: "" };

const SenderText = Schema.fromJsonString(Sender);
export const writeSender = Schema.encodeSync(SenderText);
const BoxesText = Schema.fromJsonString(Boxes);
export const writeBoxes = Schema.encodeSync(BoxesText);
const readSender = rowsOf(Schema.Struct({ sender: SenderText, boxes: BoxesText }));

export const findSender = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [row] = yield* readSender(sql`SELECT sender, boxes FROM shop_sender`);
  return row ?? { sender: null, boxes: [] };
});

export const refused = (says: Said) => staffRefusal("condition", says);

/** Waiting labels for a page of orders. */
export const waitingLabels = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* sql<{ order_id: string; state: "asked" | "booked" }>`
    SELECT order_id, state FROM shop_bookings WHERE parcel IS NULL AND state IN ('asked', 'booked')
    AND order_id IN (SELECT value FROM json_each(${JSON.stringify(orders)}))`;
  return new Map(rows.map(({ order_id, state }) => [order_id, state]));
});
