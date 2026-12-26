import type { Said } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import type { orders } from "../contract/orders.ts";
import {
  countParcels,
  hasLeft,
  isOut,
  isStranded,
  type ParcelRow,
  parcelsOf,
} from "../orders/parcels.ts";
import { followMoney } from "../orders/paying.ts";
import { itemsIn, type LineRow, linesOf, poolOf, writeTaxes } from "../orders/rows.ts";
import { drop } from "../rules/books.ts";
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

/** How many of each thing in a parcel nobody can sell any more. */
const unfitIn = Effect.fnUntraced(function* (
  { things }: ParcelRow,
  { state, unfit = [] }: Pick<InputOf<typeof orders, "report">, "state" | "unfit">,
) {
  if (state === "lost") return things.map(({ line, quantity }) => ({ line, unfit: quantity }));
  const said = Map.groupBy(unfit, ({ line }) => line);
  const counts = things.map(({ line, quantity }) => ({
    line,
    quantity,
    unfit: (said.get(line) ?? []).reduce((sum, one) => sum + one.quantity, 0),
  }));
  const isKnown = unfit.every(({ line }) => things.some((thing) => thing.line === line));
  if (
    (state !== "back" && unfit.length) ||
    !isKnown ||
    counts.some((one) => one.unfit > one.quantity)
  )
    return yield* staffRefusal("invalid", forStaff.said("parcel.unfit"), { fields: ["unfit"] });
  return counts;
});

/**
 * A cancelled order wants nothing more, so what comes back of it is decided at once. If nothing else of
 * it is out, its delivery is worth nothing either.
 */
const endPieces = Effect.fnUntraced(function* (
  parcel: ParcelRow,
  lines: readonly LineRow[],
  isLast: boolean,
) {
  const { sql } = yield* Database;
  const inIt = (line: LineRow) =>
    parcel.things.find((thing) => thing.line === line.id)?.quantity ?? 0;
  return lines.flatMap((line): readonly Statement<object>[] => {
    const units = line.kind === "item" ? inIt(line) : line.quantity;
    if (units === 0 || (line.kind === "delivery" && !isLast)) return [];
    const { left } = drop(poolOf(line), units);
    return [
      sql`UPDATE shop_order_lines SET cancelled = cancelled + ${line.kind === "item" ? units : 0},
        unbilled_value = ${left.value}, unbilled_taxes = ${writeTaxes(left.taxes)}
        WHERE id = ${line.id}`,
    ];
  });
});

/**
 * Each report corrects the one before. The stock follows what staff decided and not the report, because
 * the order took its pieces when it was placed.
 */
export const reportParcel = Effect.fn("orders.report")(function* ({
  id,
  parcel: number,
  ...said
}: InputOf<typeof orders, "report">) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const order = yield* placedOrder(id);
  if (order.collects) return yield* refused(forStaff.said("order.isCollected"));
  const parcel = yield* parcelToReport(id, number);
  const isDecided = parcel.decided !== null;
  const strands = isStranded(said);
  // Its things are promised again by then, or their money went back.
  if (isDecided && !strands) return yield* refused(forStaff.said("parcel.isDecided"));
  const unfit = JSON.stringify(yield* unfitIn(parcel, said));
  const endsNow = order.status === "cancelled" && strands && !isDecided;
  const others = ((yield* parcelsOf([id])).get(id) ?? []).filter((one) => one.id !== parcel.id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const now = yield* Clock.currentTimeMillis;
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
    // What can be sold after all goes into the stock, and what can't leaves it.
    ...(isDecided || endsNow
      ? [
          sql`UPDATE shop_variants SET stock = stock + change FROM (
              SELECT l.variant, sum(${endsNow ? sql`x.units` : sql`x.unfit`} - ${unfitOf}) AS change
              FROM shop_parcel_lines x JOIN shop_order_lines l ON l.id = x.line_id
              WHERE x.parcel_id = ${parcel.id} GROUP BY l.variant) AS moved
            WHERE shop_variants.id = moved.variant`,
        ]
      : []),
    sql`UPDATE shop_parcel_lines AS x SET unfit = ${unfitOf} WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_parcels SET ${sql.update({
      state: said.state,
      reported_at: said.state === "sent" ? null : now,
      ...(endsNow && { decided: "cancelled" }),
    })} WHERE id = ${parcel.id}`,
    ...(endsNow ? yield* endPieces(parcel, lines, !others.some(isOut)) : []),
    ...countParcels(sql, id),
  ]);
});

/** If staff have found out meanwhile that nobody paid, the order waits for its money first. */
export const sendAgain = Effect.fn("orders.sendAgain")(function* ({
  id,
  parcel: number,
}: InputOf<typeof orders, "send_again">) {
  const { sql } = yield* Database;
  const parcel = yield* parcelToReport(id, number);
  if (!isStranded(parcel) || parcel.decided !== null)
    return yield* refused(forStaff.said("order.changed"));
  const lines = itemsIn((yield* linesOf([id])).get(id) ?? []);
  yield* saveOnce([
    yield* ifStill(parcel),
    ...parcel.things.map(
      ({ line, unfit }) => sql`UPDATE shop_variants SET stock = stock - ${unfit}
        WHERE id = ${lines.find((one) => one.id === line)?.variant ?? null}`,
    ),
    // Whoever sends its things again may call the new parcel the same.
    sql`UPDATE shop_parcels SET decided = 'again', once = NULL WHERE id = ${parcel.id}`,
    ...countParcels(sql, id),
  ]);
  yield* followMoney({ order: id });
}, transaction);
