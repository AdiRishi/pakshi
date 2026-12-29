import { day, hour } from "@repo/definition/values";
import { call } from "@repo/module/contract";
import {
  Call,
  Database,
  Jobs,
  Limits,
  log,
  networkOf,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import type { Services } from "../parts/services.ts";
import { reports } from "../rules/order.ts";
import { reportParcel } from "../staff/report.ts";
import { Noticed, Standing } from "./answers.ts";
import { askCourier } from "./ask.ts";
import { bookingById, type BookingRow, findBookings, writeSaid } from "./rows.ts";

const apart = 6 * hour;
/** After that, only staff can say what became of a parcel. */
const longest = 60 * day;

export const followParcelJob = call("shop.follow_parcel", {
  input: { booking: Schema.String },
  output: Schema.Void,
});

/** Saves when Pakshi asks the courier where a parcel is. Each has one such job. */
export const followAt = Effect.fnUntraced(function* (booking: string, at: number) {
  return yield* (yield* Jobs).save(
    followParcelJob,
    { booking },
    { key: booking, at: new Date(at) },
  );
});

/** Has the order say what the courier says, unless it said the same before. Staff may have corrected that. */
const report = Effect.fnUntraced(function* (row: BookingRow, parcel: number, tracking: string) {
  const { id, courier, offer, reference, order_id: order } = row;
  const about = { id, offer: offer ?? "", reference, tracking };
  const standing = yield* askCourier(courier, { ask: "follow", about }, Standing);
  if (!standing) return;
  const { state } = standing;
  const at = standing.at.getTime();
  yield* transaction(
    Effect.gen(function* () {
      const current = yield* bookingById(id);
      if (current?.parcel !== parcel || current.state !== "booked") return;
      const { said } = current;
      if (said?.at === at && said.state === state) return;
      if (state !== "waiting")
        yield* reportParcel({
          id: order,
          parcel,
          state,
          at,
          source: { account: courier, event: JSON.stringify([id, state, at]) },
        }).pipe(
          Effect.catchTag("Refusal", (refusal) =>
            log.warning("What a courier said about a parcel doesn't fit its order", refusal),
          ),
        );
      if (said && said.at > at) return;
      const { sql } = yield* Database;
      yield* sql`UPDATE shop_bookings SET said = ${writeSaid({ state, at })} WHERE id = ${id}`;
    }),
  );
});

const readSentParcels = rowsOf(
  Schema.Struct({ number: Schema.Int, state: Schema.Literals(reports) }),
);

/** Asks where a parcel is, as long as it is on its way, and then again some hours later. */
export const followParcel = Effect.fn("shop.followParcel")(function* ({
  booking: id,
}: {
  readonly booking: string;
}) {
  const { sql, batch } = yield* Database;
  const row = yield* bookingById(id);
  const now = yield* Clock.currentTimeMillis;
  if (row?.state !== "booked" || row.tracking === null || now - row.at > longest) return;
  const [parcel] = yield* readSentParcels(sql`SELECT number, state
    FROM shop_parcels WHERE order_id = ${row.order_id} AND number = ${row.parcel} AND state <> 'packed'`);
  if (parcel)
    yield* report(row, parcel.number, row.tracking).pipe(
      Effect.catchTag("CourierUnclear", (unclear) =>
        log.warning("A courier didn't say where a parcel is", unclear),
      ),
    );
  // A new notice can correct a final result even after regular polling stopped.
  if (parcel && !["sent", "refused"].includes(parcel.state) && row.said?.state === parcel.state)
    return;
  yield* batch([yield* followAt(id, now + apart)]).pipe(Effect.catchTag("RuleBroken", Effect.die));
});

/** Real ones are a few kilobytes. */
const mostBytes = 256_000;
const answer = (status: number) => HttpServerResponse.empty({ status });

/**
 * A message of a courier. Anybody can send one, so it is only a reason to ask the courier itself, with the
 * key of the owner. That is why nobody checks who sent it.
 */
const receive = Effect.gen(function* () {
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  const courier = (yield* HttpRouter.params)["courier"] ?? "";
  const { release, visitor } = yield* Call;
  if (!release.definition.shop?.couriers?.[courier]?.notices) return answer(404);
  const mayAsk = yield* (yield* Limits).take([
    { name: ["couriers", courier, networkOf(visitor?.address ?? null)], most: 120, minutes: 1 },
    { name: ["couriers", courier], most: 600, minutes: 1 },
  ]);
  if (!mayAsk) return answer(429);
  const body = yield* Effect.promise(async () => request.text());
  if (body.length > mostBytes) return answer(413);
  const about = { headers: [...request.headers], body };
  const notice = yield* askCourier(courier, { ask: "readNotice", about }, Noticed);
  if (!notice) return answer(204);
  const { sql, batch } = yield* Database;
  const [row] = yield* findBookings(
    "reference" in notice
      ? sql`b.courier = ${courier} AND b.reference = ${notice.reference}`
      : sql`b.courier = ${courier} AND b.tracking = ${notice.tracking}`,
  );
  if (row) yield* batch([yield* followAt(row.id, yield* Clock.currentTimeMillis)]);
  return answer(204);
}).pipe(
  // The courier comes again, and else Pakshi asks by the clock.
  Effect.catchCause((cause) =>
    Effect.as(log.warning("A message of a courier couldn't be read", cause), answer(503)),
  ),
);

/** `POST /pakshi/couriers/<courier>`. */
export const courierRoute = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<Services>();
    yield* router.add(
      "POST",
      "/pakshi/couriers/:courier",
      receive.pipe(Effect.provideContext(services)),
    );
  }),
);
