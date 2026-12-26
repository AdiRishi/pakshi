import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, type ReadThing, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { couriers } from "../contract/couriers.ts";
import { weightsOf } from "../delivery/rows.ts";
import { linesOf, orderById, toSendOf } from "../orders/rows.ts";
import { idIn } from "../staff/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import {
  bookingById,
  type BookingRow,
  findBookings,
  findSender,
  markOf,
  writeSender,
} from "./rows.ts";
import { Couriers } from "./service.ts";

type Input<Name extends keyof (typeof couriers)["operations"]> = InputOf<typeof couriers, Name>;

/** What the site says about a courier. It can have left one out since a parcel was booked. */
export const aboutCourier = Effect.fnUntraced(function* (id: string) {
  const about = (yield* Call).release.definition.shop?.couriers?.[id];
  return { title: about?.title ?? id, cancels: about?.cancels ?? false, isThere: Boolean(about) };
});

export const showCouriers = Effect.fnUntraced(function* () {
  const { missing } = yield* Couriers;
  const all = Object.entries((yield* Call).release.definition.shop?.couriers ?? {});
  return {
    couriers: yield* Effect.forEach(all, ([id, { title, secrets }]) =>
      Effect.map(missing(id), (names) => ({
        id,
        title,
        missing: names.map((name) => ({ name, help: secrets[name] ?? "" })),
      })),
    ),
    sender: yield* findSender,
  };
});

export const saveSender = Effect.fnUntraced(function* ({ sender }: Input<"save_sender">) {
  const { sql } = yield* Database;
  if (!sender.name || !sender.line1 || !sender.city || !sender.country)
    return yield* staffRefusal("invalid", forStaff.said("courier.sender"), { fields: ["sender"] });
  yield* sql`INSERT INTO shop_sender (id, sender) VALUES (1, ${writeSender(sender)})
    ON CONFLICT (id) DO UPDATE SET sender = excluded.sender`;
});

export const presentBooking = Effect.fnUntraced(function* (row: BookingRow) {
  const { title, cancels } = yield* aboutCourier(row.courier);
  const order = yield* orderById(row.order_id);
  return {
    id: row.id,
    courier: title,
    service: row.service ?? "",
    price: wireMoney(row.price ?? 0, row.currency ?? ""),
    state: row.state === "offered" ? ("asked" as const) : row.state,
    tracking: row.tracking,
    trackingUrl: row.tracking_url,
    because: row.because,
    parcel: row.parcel,
    isForOldAddress: order !== null && row.address !== (yield* markOf(order)),
    canCancel: cancels && row.state === "booked" && row.parcel === null,
    at: row.at,
  };
});

export const showBookings = Effect.fnUntraced(function* ({ order: id }: Input<"of_order">) {
  const { sql } = yield* Database;
  const rows = yield* findBookings(sql`b.order_id = ${id} AND b.state <> 'offered'`);
  const [last] = yield* findBookings(
    sql`b.id = (SELECT id FROM shop_bookings ORDER BY at DESC LIMIT 1)`,
  );
  const order = yield* orderById(id);
  const lines = order ? toSendOf(order, (yield* linesOf([id])).get(id) ?? []) : [];
  const weightOf = yield* weightsOf(lines.flatMap(({ variant }) => variant ?? []));
  const weights = lines.map(({ variant, quantity }) => {
    const grams = weightOf(variant ?? "");
    return grams === null ? null : grams * quantity;
  });
  return {
    bookings: yield* Effect.forEach(rows, presentBooking),
    grams: weights.includes(null)
      ? null
      : weights.reduce((sum: number, one) => sum + (one ?? 0), 0),
    box: last?.box ?? null,
  };
});

/** Bookings that a courier hasn't answered about since before a time, the latest first. */
export const findSilent = Effect.fnUntraced(function* (before: number) {
  const { sql } = yield* Database;
  const rows = yield* findBookings(sql`b.state = 'asked' AND b.at < ${before}`);
  return yield* Effect.forEach(rows, ({ courier, order_id: order, at }) =>
    Effect.gen(function* () {
      const { title } = yield* aboutCourier(courier);
      return { title, number: String((yield* orderById(order))?.number ?? ""), at };
    }),
  );
});

/** An order as the activity log knows it, with what was booked for it. */
export const bookingThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const row = yield* bookingById(idIn(input));
  const order = row && (yield* orderById(row.order_id));
  if (!order) return null;
  const isMade = row.price !== null && row.currency !== null;
  return {
    kind: "order",
    id: order.id,
    name: `#${order.number ?? ""}`,
    needs: "orders.read",
    accountId: order.account_id,
    fields: {
      service: { label: forStaff.said("log.courier"), value: row.service },
      price: {
        label: forStaff.said("log.price"),
        value: isMade ? wireMoney(row.price ?? 0, row.currency ?? "") : null,
      },
      tracking: { label: forStaff.said("log.tracking"), value: row.tracking },
      cancelled: { label: forStaff.said("log.cancelled"), value: row.state === "cancelled" },
    },
  };
});
