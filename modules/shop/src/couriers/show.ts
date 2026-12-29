import { wireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkPerson,
  Database,
  mayDo,
  type ReadThing,
  rowsOf,
  Site,
  staffRefusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Connection, type couriers } from "../contract/couriers.ts";
import { weightsOf } from "../delivery/rows.ts";
import { costOf, linesOf, orderById, toSendOf } from "../orders/rows.ts";
import { orderAccess } from "../staff/lines.ts";
import { idIn } from "../staff/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { askCourier } from "./ask.ts";
import {
  bookingById,
  type BookingRow,
  findBookings,
  findSender,
  markOf,
  writeBoxes,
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
  const { staff, release } = yield* Call;
  if (!mayDo(staff, "settings.edit")) yield* checkPerson("orders.fulfil");
  const { missing } = yield* Couriers;
  const { address } = yield* Site;
  const all = Object.entries(release.definition.shop?.couriers ?? {});
  return {
    couriers: yield* Effect.forEach(
      all,
      Effect.fnUntraced(function* ([id, { title, secrets, notices }]) {
        const names = yield* missing(id);
        const state = names.length
          ? ("missing" as const)
          : yield* askCourier(id, { ask: "check", about: null }, Connection).pipe(
              Effect.catchTag("CourierUnclear", () => Effect.succeed("unclear" as const)),
            );
        return {
          id,
          title,
          state,
          missing: names.map((name) => ({ name, help: secrets[name] ?? "" })),
          noticesTo: notices ? new URL(`/pakshi/couriers/${id}`, address).href : null,
        };
      }),
      { concurrency: 3 },
    ),
    ...(yield* findSender),
  };
});

const readUse = rowsOf(Schema.Struct({ name: Schema.NullOr(Schema.String) }));

export const saveSender = Effect.fnUntraced(function* ({ sender, boxes }: Input<"save">) {
  const { sql } = yield* Database;
  const [language] = (yield* Call).release.definition.languages;
  const [left] = yield* readUse(sql`SELECT name ->> ${language} AS name FROM shop_deliveries
    WHERE carrier IS NOT NULL
      AND carrier ->> 'box' NOT IN (SELECT value FROM json_each(${JSON.stringify(boxes.map(({ id }) => id))}))`);
  if (left)
    return yield* staffRefusal(
      "condition",
      forStaff.said("courier.boxUsed", { delivery: left.name ?? "" }),
      { fields: ["boxes"] },
    );
  if (!sender.name || !sender.line1 || !sender.city || !sender.country)
    return yield* staffRefusal("invalid", forStaff.said("courier.sender"), { fields: ["sender"] });
  yield* sql`INSERT INTO shop_sender (id, sender, boxes) VALUES (1, ${writeSender(sender)}, ${writeBoxes(boxes)})
    ON CONFLICT (id) DO UPDATE SET sender = excluded.sender, boxes = excluded.boxes`;
});

export const presentBooking = Effect.fnUntraced(function* (row: BookingRow) {
  if (
    !row.items ||
    row.state === "offered" ||
    row.price === null ||
    row.currency === null ||
    row.service === null
  )
    return yield* Effect.die(new Error("An offer has no booking yet."));
  const { title, cancels } = yield* aboutCourier(row.courier);
  const access = yield* orderAccess;
  const order = yield* orderById(row.order_id);
  return {
    id: row.id,
    courier: title,
    service: row.service,
    items: row.items,
    said: row.said,
    price: access.money(row.price, row.currency),
    state: row.state,
    tracking: row.tracking,
    trackingUrl: row.tracking_url,
    because: access.payments ? row.because : null,
    parcel: row.parcel,
    isForOldAddress: order !== null && row.address !== (yield* markOf(order)),
    canCancel: cancels && row.state === "booked" && (!row.said || row.said.state === "waiting"),
    at: row.at,
  };
});

const readBookedServices = rowsOf(Schema.Struct({ service: Schema.String }));

export const showBookings = Effect.fnUntraced(function* ({ order: id }: Input<"of_order">) {
  const { sql } = yield* Database;
  const rows = yield* findBookings(sql`b.order_id = ${id} AND b.state <> 'offered'`);
  const [last] = yield* findBookings(
    sql`b.id = (SELECT id FROM shop_bookings WHERE state = 'booked' ORDER BY at DESC LIMIT 1)`,
  );
  const order = yield* orderById(id);
  const all = (yield* linesOf([id])).get(id) ?? [];
  const lines = order ? toSendOf(order, all) : [];
  const weightOf = yield* weightsOf(lines.flatMap(({ variant }) => variant ?? []));
  const [lastService] = yield* readBookedServices(sql`SELECT service FROM shop_bookings
    WHERE delivery_id = ${order?.delivery_id ?? null} AND state = 'booked' ORDER BY at DESC LIMIT 1`);
  const { money } = yield* orderAccess;
  const quote = order?.postage;
  return {
    buyerCharge: order && all.length ? money(costOf(all).delivery.price, order.currency) : null,
    quote: quote ? { ...quote, price: money(...quote.price.$money) } : null,
    bookings: yield* Effect.forEach(rows, presentBooking),
    weights: Object.fromEntries(lines.map(({ id, variant }) => [id, weightOf(variant ?? "")])),
    usual: lastService?.service ?? null,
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
      discarded: { label: forStaff.said("log.discarded"), value: row.state === "discarded" },
      cancelled: { label: forStaff.said("log.cancelled"), value: row.state === "cancelled" },
    },
  };
});
