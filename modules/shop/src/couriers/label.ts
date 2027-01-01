import type { InputOf } from "@repo/module/contract";
import { Database, log, staffRefusal, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";

import type { couriers } from "../contract/couriers.ts";
import { orderById } from "../orders/rows.ts";
import { orderChanged } from "../staff/refuse.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Cancelled } from "./answers.ts";
import { askCourier } from "./ask.ts";
import { lookAt, lookLater } from "./book.ts";
import { bookingById, markOf, refused } from "./rows.ts";
import { Couriers } from "./service.ts";
import { aboutCourier } from "./show.ts";

const bookedOne = Effect.fnUntraced(function* (id: string) {
  const row = yield* bookingById(id);
  if (row?.state !== "booked")
    return yield* staffRefusal("not_found", forStaff.said("courier.noLabel"));
  return { row, ...(yield* aboutCourier(row.courier)) };
});

const printable = Effect.fnUntraced(function* (id: string) {
  const found = yield* bookedOne(id);
  const order = yield* orderById(found.row.order_id);
  if (!order || found.row.address !== (yield* markOf(order)))
    return yield* refused(forStaff.said("courier.old"));
  return found;
});

const silent = (title: string) => refused(forStaff.said("courier.silent", { title }));

/** Pakshi keeps no copy, because the address of the buyer is on it. The courier has it for as long as it wants. */
export const openLabel = Effect.fn("couriers.label")(function* ({
  id,
}: InputOf<typeof couriers, "label">) {
  const { row, title } = yield* printable(id);
  const pdf = yield* Effect.gen(function* () {
    const now = yield* lookAt(row);
    if (now?.state !== "booked") return null;
    return yield* (yield* Couriers).loadLabel(now.label);
  }).pipe(
    Effect.catchTag("CourierUnclear", (unclear) =>
      Effect.andThen(log.warning("A label didn't load", unclear), Effect.fail(silent(title))),
    ),
  );
  if (!pdf) return yield* staffRefusal("not_found", forStaff.said("courier.noLabel"));
  // The destination can change while the courier sends the PDF.
  yield* printable(id);
  return { pdf: Base64.encode(pdf) };
});

/** A late answer to the refund request must never put a destroyed label back in use. */
export const discardLabel = Effect.fn("couriers.discard")(function* ({
  id,
}: InputOf<typeof couriers, "discard">) {
  const { sql } = yield* Database;
  const [changed] = yield* sql`UPDATE shop_bookings SET state = 'discarded'
    WHERE id = ${id} AND state = 'cancelling' RETURNING id`;
  if (!changed) return yield* orderChanged;
});

export const cancelBooking = Effect.fn("couriers.cancel")(function* ({
  id,
}: InputOf<typeof couriers, "cancel">) {
  const { sql, batch } = yield* Database;
  const { row, title } = yield* transaction(
    Effect.gen(function* () {
      const found = yield* bookedOne(id);
      if (found.row.parcel !== null) return yield* refused(forStaff.said("courier.used"));
      if (!found.cancels)
        return yield* refused(forStaff.said("courier.cancelThere", { title: found.title }));
      yield* batch([
        sql`UPDATE shop_bookings SET state = 'cancelling' WHERE id = ${id}`,
        yield* lookLater(id),
      ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
      return found;
    }),
  );
  const { offer, reference } = row;
  const answer = yield* askCourier(
    row.courier,
    { ask: "cancel", about: { id, offer: offer ?? "", reference } },
    Cancelled,
  ).pipe(
    Effect.catchTag("CourierUnclear", (unclear) =>
      Effect.andThen(log.warning("A label wasn't cancelled", unclear), Effect.fail(silent(title))),
    ),
  );
  if (answer === "processing") return;
  yield* sql`UPDATE shop_bookings SET state = ${answer ? "booked" : "cancelled"}
    WHERE id = ${id} AND state = 'cancelling'`;
  if (answer)
    return yield* refused(forStaff.said("courier.saidNo", { title, why: answer.refused }));
});
