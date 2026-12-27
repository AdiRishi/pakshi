import type { Said } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Database, Events, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { cashNeverCame, takeCash } from "../orders/cash.ts";
import {
  countParcels,
  hasLeft,
  isOut,
  isStranded,
  moves,
  moveValues,
  type ParcelRow,
  parcelsOf,
} from "../orders/parcels.ts";
import { followMoney } from "../orders/paying.ts";
import { hereOf, itemsIn, type LineRow, linesOf, type OrderRow, statusOf } from "../orders/rows.ts";
import { giveBack, takeStock } from "../stock/change.ts";
import { forStaff } from "../texts/staff/index.ts";
import { onlyIf, placedOrder, refuseWith, saveOnce } from "./refuse.ts";

const refused = (why: Said) => staffRefusal("condition", why);

/** The parcel with this number, or the only one that can be meant. */
export const parcelToReport = Effect.fnUntraced(function* (order: string, number: number | null) {
  const all = ((yield* parcelsOf([order])).get(order) ?? []).filter(hasLeft);
  const [parcel, other] = all.filter((one) =>
    number === null ? one.decided === null : one.number === number,
  );
  if (!parcel) return yield* staffRefusal("not_found", forStaff.said("order.noParcel"));
  if (other)
    return yield* staffRefusal("invalid", forStaff.said("parcel.which"), { fields: ["parcel"] });
  return parcel;
});

/** Stops a batch if a colleague or the courier has said something else about a parcel in the meantime. */
export const ifStill = Effect.fnUntraced(function* ({ id, order_id, state, decided }: ParcelRow) {
  const { sql } = yield* Database;
  return yield* onlyIf(
    order_id,
    sql`EXISTS (SELECT 1 FROM shop_parcels WHERE id = ${id} AND state = ${state}
      AND decided IS ${decided})`,
  );
});

type Report = InputOf<typeof orders, "report">;

/** How many of each thing in a parcel nobody can sell any more. */
const unfitIn = Effect.fnUntraced(function* (
  { things }: ParcelRow,
  { state, unfit }: Pick<Report, "state" | "unfit">,
) {
  // Code can't look into a parcel, so what comes back is for nobody to buy until somebody has.
  if (state === "lost" || (state === "back" && !unfit))
    return things.map(({ line, quantity }) => ({ line, unfit: quantity }));
  const said = Map.groupBy(unfit ?? [], ({ line }) => line);
  const counts = things.map(({ line, quantity }) => ({
    line,
    quantity,
    unfit: (said.get(line) ?? []).reduce((sum, one) => sum + one.quantity, 0),
  }));
  const isKnown = (unfit ?? []).every(({ line }) => things.some((thing) => thing.line === line));
  if (
    (state !== "back" && unfit?.length) ||
    !isKnown ||
    counts.some((one) => one.unfit > one.quantity)
  )
    return yield* staffRefusal("invalid", forStaff.said("parcel.unfit"), { fields: ["unfit"] });
  return counts;
});

/**
 * Couriers send their reports late and in any order. An old one changes nothing, except that a parcel
 * arrived which somebody thought was lost.
 */
const isOld = ({ state, reported_at: last }: ParcelRow, said: Report["state"], at: number) =>
  last !== null && at < last && !(state === "lost" && said === "delivered");

/**
 * It arrived after staff had decided. If its things are only to be sent again, that is taken back. Either
 * way they have to see it, because they can have packed them or given the money back.
 */
const arriveLate = Effect.fnUntraced(function* (
  parcel: ParcelRow,
  order: OrderRow,
  lines: readonly LineRow[],
  at: number,
) {
  const { sql } = yield* Database;
  const { things, decided } = parcel;
  const { id, status } = order;
  const lineOf = (id: string) => lines.find((line) => line.id === id);
  const isStillHere = things.every(({ line, quantity }) => {
    const found = lineOf(line);
    return found && hereOf(found) >= quantity;
  });
  const undoes = decided === "again" && status === "placed" && isStillHere;
  yield* saveOnce([
    yield* ifStill(parcel),
    sql`UPDATE shop_parcels SET arrived_at = ${at}, reported_at = ${at}
      WHERE id = ${parcel.id}`,
    ...(undoes
      ? [
          ...(yield* giveBack(
            things.map(({ line, unfit }) => ({
              variant: lineOf(line)?.variant ?? null,
              units: unfit,
            })),
            { reason: "parcel", order: id },
          )),
          sql`UPDATE shop_parcel_lines SET unfit = 0 WHERE parcel_id = ${parcel.id}`,
          sql`UPDATE shop_parcels SET state = 'delivered', decided = NULL
            WHERE id = ${parcel.id}`,
          ...(yield* moveValues(parcel, lines, moves.outAgain)),
        ]
      : []),
    ...countParcels(sql, id),
    ...(parcel.arrived_at === null
      ? yield* (yield* Events).save("order.reported", {
          orderId: id,
          parcel: parcel.number,
          state: "delivered",
        })
      : []),
  ]);
  yield* takeCash(order, parcel, at);
});

/** A cancelled order wants nothing more, so what comes back of it is decided at once. */
const endPieces = Effect.fnUntraced(function* ({ id }: ParcelRow) {
  const { sql } = yield* Database;
  return sql`UPDATE shop_order_lines SET cancelled = cancelled + units
    FROM (SELECT line_id, units FROM shop_parcel_lines WHERE parcel_id = ${id}) AS x
    WHERE shop_order_lines.id = x.line_id AND kind = 'item'`;
});

/**
 * Each report corrects the one before. The stock follows what staff decided and not the report, because
 * the order took its pieces when it was placed.
 */
export const reportParcel = Effect.fn("orders.report")(function* ({
  id,
  parcel: number,
  at: told,
  ...said
}: Report) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const order = yield* placedOrder(id);
  if (order.collects) return yield* refused(forStaff.said("order.isCollected"));
  const parcel = yield* parcelToReport(id, number);
  const now = yield* Clock.currentTimeMillis;
  const at = Math.min(told ?? now, now);
  const { state, unfit: given } = said;
  if (isOld(parcel, state, at)) return;
  // Somebody has said already what of it can be sold, and the courier can't know better.
  if (state === "back" && parcel.state === "back" && !given) return;
  const counts = yield* unfitIn(parcel, said);
  // A repeat scan sets the cutoff for older reports without changing the delivery staff reviewed.
  if (
    state === parcel.state &&
    (state === "sent" || state === "refused") &&
    parcel.cash_payment === null
  ) {
    yield* sql`UPDATE shop_parcels SET reported_at = ${at} WHERE id = ${parcel.id}`;
    return;
  }
  const isDecided = parcel.decided !== null;
  const strands = isStranded(said);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const unfit = JSON.stringify(counts);
  // Its things are promised again by then, or their money went back.
  if (isDecided && !strands)
    return state === "delivered" ? yield* arriveLate(parcel, order, lines, at) : undefined;
  const endsNow = order.status === "cancelled" && strands && !isDecided;
  const unfitOf = sql`coalesce((SELECT value ->> 'unfit' FROM json_each(${unfit})
    WHERE value ->> 'line' = x.line_id), 0)`;
  yield* saveOnce([
    yield* ifStill(parcel),
    ...(strands && isOut(parcel)
      ? [
          refuse(
            forStaff.said("order.cameBack"),
            sql`SELECT 1 FROM shop_order_lines l JOIN shop_parcel_lines x ON x.line_id = l.id
              WHERE x.parcel_id = ${parcel.id} AND l.returned > l.sent - x.units`,
          ),
        ]
      : []),
    ...(strands === isOut(parcel)
      ? yield* moveValues(
          parcel,
          lines,
          endsNow ? moves.ended : strands ? moves.back : moves.outAgain,
        )
      : []),
    // What can be sold after all goes into the stock, and what can't leaves it.
    ...(isDecided || endsNow
      ? yield* giveBack(
          parcel.things.map(({ line, quantity, unfit: before }, index) => ({
            variant: lines.find((one) => one.id === line)?.variant ?? null,
            units: (endsNow ? quantity : before) - (counts[index]?.unfit ?? 0),
          })),
          { reason: "parcel", order: id },
        )
      : []),
    sql`UPDATE shop_parcel_lines AS x SET unfit = ${unfitOf} WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_parcels SET ${sql.update({
      state,
      reported_at: at,
      looked_at: state === "back" && given ? now : null,
      arrived_at: null,
      ...(endsNow && { decided: "cancelled" }),
    })} WHERE id = ${parcel.id}`,
    ...(endsNow ? [yield* endPieces(parcel)] : []),
    ...countParcels(sql, id),
    ...(state === parcel.state
      ? []
      : yield* (yield* Events).save("order.reported", {
          orderId: id,
          parcel: parcel.number,
          state,
        })),
  ]);
  // The courier has the money of what is delivered, and of nothing else.
  if (state === "delivered" && parcel.cash_payment === null) yield* takeCash(order, parcel, at);
  else if (state !== "delivered") yield* cashNeverCame(parcel);
}, transaction);

export const markDelivered = Effect.fn("orders.markDelivered")(function* ({
  id,
  revision,
}: InputOf<typeof orders, "mark_delivered">) {
  const order = yield* placedOrder(id);
  if (order.revision !== revision || statusOf(order) !== "sent")
    return yield* refused(forStaff.said("order.changed"));
  const parcels = (yield* parcelsOf([id])).get(id) ?? [];
  if (parcels.some(({ state }) => state === "refused"))
    return yield* refused(forStaff.said("parcel.refused"));
  for (const parcel of parcels)
    if (parcel.state === "sent")
      yield* reportParcel({ id, parcel: parcel.number, state: "delivered" });
}, transaction);

/** Somebody has read that a parcel arrived after all. */
export const markArrivalSeen = Effect.fn("orders.arrivalSeen")(function* ({
  id,
  parcel: number,
}: InputOf<typeof orders, "arrival_seen">) {
  const { sql } = yield* Database;
  const { id: parcel } = yield* parcelToReport(id, number);
  yield* sql`UPDATE shop_parcels SET arrived_at = NULL WHERE id = ${parcel}`;
});

/**
 * Whether staff can decide about the things of a parcel. It has to be back or lost, nobody may have
 * decided, and somebody must have looked into one that is back.
 */
export const checkUndecided = Effect.fnUntraced(function* (parcel: ParcelRow) {
  if (!isStranded(parcel) || parcel.decided !== null)
    return yield* refused(forStaff.said("order.changed"));
  if (parcel.state === "back" && parcel.looked_at === null)
    return yield* refused(forStaff.said("parcel.look"));
});

/** If staff have found out meanwhile that nobody paid, the order waits for its money first. */
export const sendAgain = Effect.fn("orders.sendAgain")(function* ({
  id,
  parcel: number,
}: InputOf<typeof orders, "send_again">) {
  const { sql } = yield* Database;
  const parcel = yield* parcelToReport(id, number);
  yield* checkUndecided(parcel);
  const lines = itemsIn((yield* linesOf([id])).get(id) ?? []);
  yield* saveOnce([
    yield* ifStill(parcel),
    ...(yield* takeStock(
      parcel.things.map(({ line, unfit }) => ({
        variant: lines.find((one) => one.id === line)?.variant ?? null,
        units: unfit,
      })),
      { reason: "parcel", order: id },
    )),
    // Whoever sends its things again may call the new parcel the same.
    sql`UPDATE shop_parcels SET decided = 'again', once = NULL WHERE id = ${parcel.id}`,
    ...countParcels(sql, id),
  ]);
  yield* followMoney({ order: id });
}, transaction);
