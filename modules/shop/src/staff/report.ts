import type { Said } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Database, Events, hash, staffRefusal, transaction } from "@repo/module/runtime";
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
import { cameBack, lateUnits } from "../orders/returned.ts";
import { itemsIn, type LineRow, linesOf, type OrderRow, statusOf } from "../orders/rows.ts";
import { add, drop } from "../rules/books.ts";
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

/** An earlier delivery can explain a loss, but cannot reinstate a reversed cash receipt. */
function applies(parcel: ParcelRow, { state, unfit, at: told }: Report, at: number) {
  if (state === "back" && parcel.state === "back" && !unfit && parcel.late_delivery_at === null)
    return false;
  if (parcel.decided && !isStranded({ state }) && state !== "delivered") return false;
  if (state === "delivered" && parcel.late_delivery_at !== null) return false;
  if (parcel.reported_at === null || at > parcel.reported_at) return true;
  if (at === parcel.reported_at && (told === undefined || state !== "delivered" || !parcel.collect))
    return true;
  if (state !== "delivered") return false;
  return (
    (parcel.state === "lost" || at === parcel.reported_at) &&
    !parcel.observations.some(
      (one) =>
        one.applied && one.state === "delivered" && (parcel.collect !== null || one.at >= at),
    )
  );
}

/** The original fulfils these units. Only those credited earlier re-enter the order. */
export const promoteOriginal = Effect.fnUntraced(function* (
  parcel: ParcelRow,
  lines: readonly LineRow[],
  units: ReturnType<typeof lateUnits>,
) {
  const { sql } = yield* Database;
  const recovered = new Map(units.map((item) => [item.line, item.recovered]));
  return [
    yield* ifStill(parcel),
    ...(yield* giveBack(
      units.map((item) => ({
        variant: lines.find((line) => line.id === item.line)?.variant ?? null,
        units: item.unfit - item.replacement - item.recovered,
      })),
      { reason: "parcel", order: parcel.order_id },
    )),
    sql`UPDATE shop_parcel_lines AS x SET unfit = 0, recovered = coalesce(
      (SELECT value->>'recovered' FROM json_each(${JSON.stringify(units)}) WHERE value->>'line' = x.line_id), 0)
      WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_order_lines SET cancelled = cancelled - x.recovered FROM shop_parcel_lines x
      WHERE x.parcel_id = ${parcel.id} AND x.line_id = shop_order_lines.id AND x.recovered > 0`,
    sql`UPDATE shop_parcels SET state = 'delivered', decided = NULL WHERE id = ${parcel.id}`,
    ...(yield* moveValues(parcel, lines, (line, piece) => {
      const { gone, left } = drop(piece, recovered.get(line.id) ?? 0);
      const moved = moves.outAgain(line, left);
      return { here: moved.here, out: add(moved.out, gone) };
    })),
  ];
});

/**
 * It arrived after staff had decided. If its things are only to be sent again, that is taken back. Either
 * way they have to see it, because they can have packed them or given the money back.
 */
const arriveLate = Effect.fnUntraced(function* (
  parcel: ParcelRow,
  order: OrderRow,
  lines: readonly LineRow[],
  at: number,
  event: string,
) {
  const { sql } = yield* Database;
  const { id } = order;
  const resend = parcel.decided === "again" && order.status === "placed";
  const units = resend ? lateUnits(lines, (yield* parcelsOf([id])).get(id) ?? [], parcel) : [];
  const covered = units.every((item) => item.ordinary + item.recovered === item.quantity);
  const restored = units.some((item) => item.recovered > 0);
  const promote =
    covered && units.some((item) => item.ordinary > 0) && (!restored || !!parcel.collect);
  yield* saveOnce([
    ...(promote ? yield* promoteOriginal(parcel, lines, units) : [yield* ifStill(parcel)]),
    sql`UPDATE shop_parcels SET arrived_at = ${at}, late_delivery_at = ${at}, reported_at = ${at}
      WHERE id = ${parcel.id}`,
    ...countParcels(sql, id),
    ...(yield* (yield* Events).save("order.reported", {
      orderId: id,
      parcel: parcel.number,
      state: "delivered",
    })),
  ]);
  const recovery = covered && restored ? (promote ? "mixed" : "cancelled") : null;
  yield* takeCash(order, parcel, at, event, recovery);
});

/** Only the reserved part goes back on the shelf for another dispatch. */
const undoMixed = Effect.fnUntraced(function* (parcel: ParcelRow, lines: readonly LineRow[]) {
  const { sql } = yield* Database;
  return [
    ...(yield* moveValues(parcel, lines, (line, piece) => {
      const { left } = drop(piece, parcel.recovered[line.id] ?? 0);
      const { here, out } = moves.ended(line, piece);
      return { here: add(here, left), out };
    })),
    sql`UPDATE shop_order_lines SET cancelled = cancelled + x.recovered FROM shop_parcel_lines x
      WHERE x.parcel_id = ${parcel.id} AND x.line_id = shop_order_lines.id AND x.recovered > 0`,
    sql`UPDATE shop_parcel_lines SET recovered = 0 WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_parcels SET decided = 'again' WHERE id = ${parcel.id}`,
  ];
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
export const reportParcel = Effect.fn("orders.report")(function* (said: Report) {
  const { id, parcel: number, at: told, state, source, unfit: given } = said;
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const order = yield* placedOrder(id);
  if (order.collects) return yield* refused(forStaff.said("order.isCollected"));
  const inspection = given ? JSON.stringify(given) : null;
  const event = source
    ? yield* hash("courier", source.account, source.event)
    : told === undefined
      ? crypto.randomUUID()
      : yield* hash("scan", id, JSON.stringify([number, state, told, inspection]));
  // Resolve a retry before looking for an undecided parcel. The replacement may now be the only one.
  const [before] =
    yield* sql`SELECT p.order_id = ${id} AND (${number} IS NULL OR p.number = ${number})
      AND r.state = ${state} AND (${told ?? null} IS NULL OR r.at = ${told ?? null})
      AND r.inspection IS ${inspection} AS same
    FROM shop_parcel_reports r JOIN shop_parcels p ON p.id = r.parcel_id WHERE r.event = ${event}`;
  if (before) {
    if (before["same"]) return;
    return yield* refused(forStaff.said("order.changed"));
  }
  const parcel = yield* parcelToReport(id, number);
  const now = yield* Clock.currentTimeMillis;
  const at = Math.min(told ?? now, now);
  const applied = applies(parcel, said, at);
  yield* sql`INSERT INTO shop_parcel_reports ${sql.insert({
    event,
    parcel_id: parcel.id,
    state,
    at: told ?? now,
    received_at: now,
    inspection,
    applied: Number(applied),
  })}`;
  if (!applied) return;
  const keepInspection = state === "back" && parcel.state === "back" && !given;
  const counts = keepInspection ? parcel.things : yield* unfitIn(parcel, said);
  if (parcel.decided === "cancelled" && (given || state === "lost")) {
    const [inspected] = yield* sql`SELECT 1 FROM shop_returns WHERE order_id=${id}
      AND parcel=${parcel.number} AND origin='carrier' AND revision IS NOT NULL`;
    if (inspected) return yield* refused(forStaff.said("order.changed"));
  }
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
  if (isDecided && !strands) return yield* arriveLate(parcel, order, lines, at, event);
  const endsNow = order.status === "cancelled" && strands && !isDecided;
  const mixed = Object.keys(parcel.recovered).length > 0;
  const undo = mixed && strands && !endsNow;
  const unfitOf = sql`coalesce((SELECT value ->> 'unfit' FROM json_each(${unfit})
    WHERE value ->> 'line' = x.line_id), 0)`;
  yield* saveOnce([
    yield* ifStill(parcel),
    ...((strands && (isOut(parcel) || parcel.late_cash)) || (mixed && state !== "delivered")
      ? [refuse(forStaff.said("order.cameBack"), cameBack(sql, id, parcel.number))]
      : []),
    ...(undo
      ? yield* undoMixed(parcel, lines)
      : strands === isOut(parcel)
        ? yield* moveValues(
            parcel,
            lines,
            endsNow ? moves.ended : strands ? moves.back : moves.outAgain,
          )
        : []),
    // What can be sold after all goes into the stock, and what can't leaves it.
    ...(isDecided || endsNow || undo
      ? yield* giveBack(
          parcel.things.map(({ line, quantity, unfit: before }, index) => ({
            variant: lines.find((one) => one.id === line)?.variant ?? null,
            units:
              (endsNow ? quantity : undo ? (parcel.recovered[line] ?? 0) : before) -
              (counts[index]?.unfit ?? 0),
          })),
          { reason: "parcel", order: id },
        )
      : []),
    sql`UPDATE shop_parcel_lines AS x SET unfit = ${unfitOf} WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_parcels SET ${sql.update({
      state,
      reported_at: at,
      looked_at: keepInspection ? parcel.looked_at : state === "back" && given ? now : null,
      arrived_at: null,
      late_delivery_at: null,
      ...(endsNow && { decided: "cancelled" }),
    })} WHERE id = ${parcel.id}`,
    ...(endsNow ? [yield* endPieces(parcel)] : []),
    ...countParcels(sql, id),
    ...(state === parcel.state && parcel.late_delivery_at === null
      ? []
      : yield* (yield* Events).save("order.reported", {
          orderId: id,
          parcel: parcel.number,
          state,
        })),
  ]);
  // The courier has the money of what is delivered, and of nothing else.
  if (state === "delivered") yield* takeCash(order, parcel, at, event, mixed ? "mixed" : null);
  else yield* cashNeverCame(order, parcel, at);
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

export const reserveReplacement = Effect.fnUntraced(function* (parcel: ParcelRow) {
  const { sql } = yield* Database;
  const { order_id: id } = parcel;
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
    sql`UPDATE shop_parcels SET decided = 'again' WHERE id = ${parcel.id}`,
    ...countParcels(sql, id),
  ]);
  yield* followMoney({ order: id });
});
