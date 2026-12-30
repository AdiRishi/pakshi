import type { CourierParcel } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Database, log, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Connection, type couriers } from "../contract/couriers.ts";
import { checkChosen, packableFor } from "../orders/pieces.ts";
import { itemsIn, linesOf, recipientOf } from "../orders/rows.ts";
import { orderAccess } from "../staff/lines.ts";
import { releasedOrder } from "../staff/refuse.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Offered } from "./answers.ts";
import { askCourier } from "./ask.ts";
import {
  bookingById,
  findSender,
  waitingLabels,
  markOf,
  refused,
  writeBox,
  writeOffers,
} from "./rows.ts";
import { aboutCourier } from "./show.ts";

/** An order that a parcel can be booked for: paid, to be sent, and without a label that waits. */
export const orderToBook = Effect.fnUntraced(function* (
  id: string,
  items?: InputOf<typeof couriers, "book">["items"],
) {
  const order = yield* releasedOrder(id);
  if (order.paid_at === null) return yield* refused(forStaff.said("order.unpaid"));
  if (order.collects) return yield* refused(forStaff.said("order.isCollected"));
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const packable = yield* packableFor(id);
  if (order.status !== "placed" || !itemsIn(lines).some((line) => packable(line) > 0))
    return yield* refused(forStaff.said("order.changed"));
  if (items) yield* checkChosen(items, lines, packable);
  if ((yield* waitingLabels([id])).has(id)) return yield* refused(forStaff.said("courier.waits"));
  return order;
});

export const checkPostage = Effect.fnUntraced(function* (courier: string) {
  const { title, isThere } = yield* aboutCourier(courier);
  if (!isThere) return yield* staffRefusal("not_found", forStaff.said("courier.gone"));
  const state = yield* askCourier(courier, { ask: "check", about: null }, Connection).pipe(
    Effect.catchTag("CourierUnclear", () =>
      Effect.fail(refused(forStaff.said("courier.silent", { title }))),
    ),
  );
  if (state === "test") return yield* refused(forStaff.said("courier.test", { title }));
  if (state !== "ready" && state !== "pretend")
    return yield* refused(forStaff.said("courier.silent", { title }));
  return title;
});

export const parcelRates = Effect.fn("couriers.parcelRates")(function* (
  courier: string,
  about: CourierParcel,
) {
  const title = yield* checkPostage(courier);
  const answer = yield* askCourier(courier, { ask: "offers", about }, Offered).pipe(
    Effect.catchTag("CourierUnclear", (unclear) =>
      Effect.andThen(
        log.warning("A courier didn't say what a parcel costs", unclear),
        Effect.fail(refused(forStaff.said("courier.silent", { title }))),
      ),
    ),
  );
  if ("refused" in answer)
    return yield* refused(forStaff.said("courier.saidNo", { title, why: answer.refused }));
  return answer
    .map(({ days, price, ...offer }) => ({ ...offer, price: { ...price }, days: days ?? null }))
    .toSorted((one, other) => one.price.minorUnits - other.price.minorUnits);
});

export const showOffers = Effect.fn("couriers.offers")(function* ({
  id,
  order: orderId,
  courier,
  grams,
  box,
}: InputOf<typeof couriers, "offers">) {
  const { sql } = yield* Database;
  const before = yield* bookingById(id);
  if (before && before.state !== "offered") return yield* refused(forStaff.said("courier.waits"));
  const order = yield* orderToBook(orderId);
  const { phone, email, address, delivery_location: location } = order;
  const { sender } = yield* findSender;
  if (!sender || !address) return yield* refused(forStaff.said("courier.sender"));
  const offers = yield* parcelRates(courier, {
    from: location?.address ? { ...location.address, email: sender.email } : sender,
    to: { ...address, name: recipientOf(order) ?? "", phone: phone ?? "", email: email ?? "" },
    grams,
    box,
  });
  const row = {
    order_id: orderId,
    courier,
    state: "offered",
    offers: writeOffers(offers),
    address: yield* markOf(order),
    box: writeBox(box),
    at: yield* Clock.currentTimeMillis,
  };
  yield* sql`INSERT INTO shop_bookings ${sql.insert({ id, ...row })}
    ON CONFLICT (id) DO UPDATE SET ${sql.update(row)} WHERE state = 'offered'`;
  const { money } = yield* orderAccess;
  return offers.map(({ price, ...offer }) => ({
    ...offer,
    price: money(price.minorUnits, price.currency),
  }));
});
