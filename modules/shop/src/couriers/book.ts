import { hour, minute } from "@repo/definition/time";
import type { BookingAnswer, Refused } from "@repo/definition/wire";
import { call, type InputOf } from "@repo/module/contract";
import { Database, Jobs, log, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { couriers } from "../contract/couriers.ts";
import { samePieces } from "../orders/pieces.ts";
import { orderChanged } from "../staff/refuse.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Booked, Known } from "./answers.ts";
import { askCourier } from "./ask.ts";
import { followAt } from "./follow.ts";
import { checkPostage, orderToBook } from "./offers.ts";
import { bookingById, type BookingRow, markOf, refused, writeItems, writeOffers } from "./rows.ts";
import { presentBooking } from "./show.ts";

export const lookAtBookingJob = call("shop.look_at_booking", {
  input: { booking: Schema.String },
  output: Schema.Void,
});
export const lookLater = Effect.fnUntraced(function* (booking: string, wait = 2 * minute) {
  const at = new Date((yield* Clock.currentTimeMillis) + wait);
  return yield* (yield* Jobs).save(lookAtBookingJob, { booking }, { key: booking, at });
});

/** Writes down what became of a booking, unless somebody knows it already. */
const settle = Effect.fnUntraced(function* (
  id: string,
  answer: BookingAnswer | Refused,
  pending: "asked" | "cancelling" = "asked",
) {
  const { sql, batch } = yield* Database;
  const write = (change: Readonly<Record<string, string | null>>) =>
    sql`UPDATE shop_bookings SET ${sql.update(change)} WHERE id = ${id} AND state = ${pending}`;
  if ("refused" in answer) return yield* write({ state: "failed", because: answer.refused });
  switch (answer.state) {
    case "processing":
      return answer.reference ? yield* write({ reference: answer.reference }) : undefined;
    case "failed":
      return yield* write({
        state: pending === "cancelling" ? "cancelled" : "failed",
        because: answer.because ?? null,
      });
    case "booked":
      return yield* batch([
        write({
          state: "booked",
          reference: answer.reference,
          tracking: answer.tracking || null,
          tracking_url: answer.trackingUrl || null,
        }),
        yield* followAt(id, (yield* Clock.currentTimeMillis) + 6 * hour),
      ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  }
});

/**
 * Pakshi writes down that it asks before it does, and asks each booking a single time. If the answer gets
 * lost, only `look` finds out what became of it.
 */
export const bookParcel = Effect.fn("couriers.book")(function* ({
  id,
  offer,
  items,
}: InputOf<typeof couriers, "book">) {
  const { sql, batch } = yield* Database;
  const quote = yield* bookingById(id);
  if (quote?.state === "offered") yield* checkPostage(quote.courier);
  const begun = yield* transaction(
    Effect.gen(function* () {
      const row = yield* bookingById(id);
      if (!row) return yield* staffRefusal("not_found", forStaff.said("courier.askAgain"));
      if (row.state !== "offered") {
        if (row.offer !== offer || !row.items || !samePieces(row.items, items))
          return yield* orderChanged;
        return null;
      }
      if (row.courier !== quote?.courier) return yield* refused(forStaff.said("courier.askAgain"));
      const chosen = row.offers.find((one) => one.id === offer);
      if (!chosen) return yield* staffRefusal("not_found", forStaff.said("courier.askAgain"));
      const order = yield* orderToBook(row.order_id, items);
      if (row.address !== (yield* markOf(order)))
        return yield* refused(forStaff.said("courier.moved"));
      yield* batch([
        sql`UPDATE shop_bookings SET ${sql.update({
          state: "asked",
          items: writeItems(items),
          delivery_id: order.delivery_id,
          offers: writeOffers([]),
          offer,
          service: chosen.service,
          price: chosen.price.minorUnits,
          currency: chosen.price.currency,
          at: yield* Clock.currentTimeMillis,
        })} WHERE id = ${id}`,
        yield* lookLater(id),
      ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
      return row;
    }),
  );
  if (begun)
    yield* askCourier(
      begun.courier,
      { ask: "book", about: { id, offer, reference: null } },
      Booked,
    ).pipe(
      Effect.flatMap((answer) => settle(id, answer)),
      Effect.catchTag("CourierUnclear", (unclear) =>
        log.warning("Nobody knows yet whether a courier booked a parcel", unclear),
      ),
    );
  const row = yield* bookingById(id);
  return row
    ? yield* presentBooking(row)
    : yield* staffRefusal("not_found", forStaff.said("courier.noLabel"));
});

/** Asks how a booking stands, by the reference if there is one, and else by its offer. */
export const lookAt = ({ id, courier, offer, reference }: BookingRow) =>
  askCourier(courier, { ask: "look", about: { id, offer: offer ?? "", reference } }, Known);

/** Finds out what became of a booking whose answer got lost, or that takes the courier longer. */
export const lookAtBooking = Effect.fn("shop.lookAtBooking")(function* ({
  booking: id,
}: {
  readonly booking: string;
}) {
  const { batch } = yield* Database;
  const row = yield* bookingById(id);
  if (!row || (row.state !== "asked" && row.state !== "cancelling")) return;
  const pending = row.state;
  yield* lookAt(row).pipe(
    // An empty search can mean that the courier hasn't indexed a paid label yet.
    Effect.flatMap((answer) => (answer ? Effect.asVoid(settle(id, answer, pending)) : Effect.void)),
    Effect.catchTag("CourierUnclear", (unclear) =>
      log.warning("Nobody knows yet what became of a booking", unclear),
    ),
  );
  if ((yield* bookingById(id))?.state !== pending) return;
  const since = (yield* Clock.currentTimeMillis) - row.at;
  yield* batch([yield* lookLater(id, Math.min(Math.max(since, 2 * minute), 6 * hour))]).pipe(
    Effect.catchTag("RuleBroken", Effect.die),
  );
});
