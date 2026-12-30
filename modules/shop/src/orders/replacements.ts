import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { add, drop } from "../rules/books.ts";
import { onlyIf, placedOrder } from "../staff/refuse.ts";
import { giveBack } from "../stock/change.ts";
import { carryOut } from "./carry-out.ts";
import { invoiceLateCash } from "./invoice.ts";
import { countLines, countParcels, moves, moveValues, type ParcelRow } from "./parcels.ts";
import { assignParcelLines } from "./pieces.ts";
import { lateUnits, paidOriginals } from "./returned.ts";
import { hereOf, type LineRow, linesOf, type OrderRow } from "./rows.ts";

/** Stops a batch if a colleague or the courier has said something else about a parcel in the meantime. */
export const ifStill = Effect.fnUntraced(function* ({ id, order_id, state, decided }: ParcelRow) {
  const { sql } = yield* Database;
  return yield* onlyIf(
    order_id,
    sql`EXISTS (SELECT 1 FROM shop_parcels WHERE id = ${id} AND state = ${state}
      AND decided IS ${decided})`,
  );
});

export const coversOriginal = (units: ReturnType<typeof lateUnits>) =>
  units.every((item) => item.ordinary + item.replacement + item.recovered === item.quantity);

/** The original fulfils these units. Only those credited earlier re-enter the order. */
export const promoteOriginal = Effect.fnUntraced(function* (
  parcel: ParcelRow,
  lines: readonly LineRow[],
  units: ReturnType<typeof lateUnits>,
) {
  const { sql } = yield* Database;
  if (!coversOriginal(units)) {
    const assigned = new Map(units.map((item) => [item.line, item.replacement + item.ordinary]));
    for (const line of lines) {
      if (line.kind !== "item" && hereOf(line) > 0) assigned.set(line.id, hereOf(line));
    }
    return [
      yield* ifStill(parcel),
      ...(yield* giveBack(
        units.map((item) => ({
          variant: lines.find((line) => line.id === item.line)?.variant ?? null,
          units: item.ordinary,
        })),
        { reason: "parcel", order: parcel.order_id },
      )),
      ...Array.from(
        assigned,
        ([line, count]) => sql`UPDATE shop_parcel_lines SET assigned = assigned + ${count}
        WHERE parcel_id = ${parcel.id} AND line_id = ${line}`,
      ),
      ...(yield* moveValues(parcel, lines, (line, piece) => {
        const rest = drop(piece, parcel.assigned[line.id] ?? 0).left;
        return moves.outAgain(line, drop(rest, assigned.get(line.id) ?? 0).gone);
      })),
    ];
  }
  const promotion = [
    yield* ifStill(parcel),
    ...(yield* giveBack(
      units.map((item) => ({
        variant: lines.find((line) => line.id === item.line)?.variant ?? null,
        units: item.unfit - (parcel.assigned[item.line] ?? 0) - item.replacement - item.recovered,
      })),
      { reason: "parcel", order: parcel.order_id },
    )),
    sql`UPDATE shop_parcels SET state = 'delivered', decided = NULL WHERE id = ${parcel.id}`,
  ];
  // A resend may already have used the original's share. Cash still belongs to its courier receipt.
  if (parcel.collect === null)
    return [
      ...promotion,
      sql`DELETE FROM shop_parcel_lines WHERE parcel_id = ${parcel.id}`,
      ...(yield* assignParcelLines(parcel, lines, parcel.things)),
    ];

  const recovered = new Map(units.map((item) => [item.line, item.recovered]));
  return [
    ...promotion,
    sql`UPDATE shop_parcel_lines AS x SET assigned = 0, unfit = 0, recovered = coalesce(
      (SELECT value->>'recovered' FROM json_each(${JSON.stringify(units)}) WHERE value->>'line' = x.line_id), 0)
      WHERE parcel_id = ${parcel.id}`,
    sql`UPDATE shop_order_lines SET cancelled = cancelled - x.recovered FROM shop_parcel_lines x
      WHERE x.parcel_id = ${parcel.id} AND x.line_id = shop_order_lines.id AND x.recovered > 0`,
    ...(yield* moveValues(parcel, lines, (line, piece) => {
      const rest = drop(piece, parcel.assigned[line.id] ?? 0).left;
      const { gone, left } = drop(rest, recovered.get(line.id) ?? 0);
      const moved = moves.outAgain(line, left);
      return { here: moved.here, out: add(moved.out, gone) };
    })),
  ];
});

/** Parcel numbers can be reused. Only the receipt order and the order line identify a match. */
const awaiting = (parcels: readonly ParcelRow[], replacement: ParcelRow) =>
  paidOriginals(parcels).filter(
    (p) =>
      p.id !== replacement.id &&
      p.decided === "again" &&
      !p.late_cash &&
      p.things.some((item) => replacement.things.some((thing) => thing.line === item.line)),
  );

const assignOriginals = Effect.fnUntraced(function* (
  order: OrderRow,
  parcels: readonly ParcelRow[],
  originals: ReturnType<typeof awaiting>,
  remaining?: Map<string, number>,
) {
  const { sql } = yield* Database;
  for (const original of originals) {
    const lines = (yield* linesOf([order.id])).get(order.id) ?? [];
    const units = lateUnits(lines, parcels, original, remaining);
    if (!units.some((item) => (remaining ? item.replacement : item.ordinary))) continue;
    for (const item of units)
      if (remaining && item.replacement)
        remaining.set(item.line, (remaining.get(item.line) ?? 0) - item.replacement);
    yield* carryOut([
      ...(yield* promoteOriginal(original, lines, units)),
      countLines(sql, order.id),
    ]);
    if (units.some((item) => item.recovered) && coversOriginal(units)) {
      yield* sql`UPDATE shop_parcels SET late_cash = 1 WHERE id = ${original.id}`;
      yield* invoiceLateCash(
        order,
        lines,
        original,
        original.cash_payment,
        original.late_delivery_at,
      );
    }
  }
});

/** Undoing dispatch or correcting a delivery leaves the goods reserved. */
export const fillReservations = Effect.fnUntraced(function* (
  parcels: readonly ParcelRow[],
  replacement: ParcelRow,
) {
  const originals = awaiting(parcels, replacement);
  if (!originals.length) return;
  const order = yield* placedOrder(replacement.order_id);
  yield* assignOriginals(order, parcels, originals);
  yield* carryOut(countParcels((yield* Database).sql, order.id));
});

/** An original that was paid for while its replacement was out fulfils the sale. */
export const deliveredInstead = Effect.fnUntraced(function* (
  order: OrderRow,
  parcels: readonly ParcelRow[],
  replacement: ParcelRow,
  decision: "again" | "cancelled",
) {
  const remaining = new Map(replacement.things.map(({ line, quantity }) => [line, quantity]));
  const originals = awaiting(parcels, replacement);
  if (!originals.length) return;
  const { sql } = yield* Database;
  // Release the replacement's units into the order pool before assigning them to receipts.
  yield* carryOut([
    yield* ifStill(replacement),
    sql`UPDATE shop_parcels SET decided = ${decision} WHERE id = ${replacement.id}`,
    countLines(sql, order.id),
  ]);
  yield* assignOriginals(order, parcels, originals, remaining);
  return remaining;
});

/** Release fit duplicates. Only the unfilled part still needs stock. */
export const replacementStock = (
  parcel: ParcelRow,
  lines: readonly LineRow[],
  remaining?: ReadonlyMap<string, number>,
) =>
  parcel.things.map(({ line, quantity, unfit }) => ({
    variant: lines.find((one) => one.id === line)?.variant ?? null,
    units: quantity - unfit - (remaining?.get(line) ?? quantity),
  }));
