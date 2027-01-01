import { Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import { ReturnedThings } from "../contract/orders.ts";
import { Origin, Resolution } from "../contract/returns.ts";
import { drop, take, type Pool } from "../rules/books.ts";
import { parcelStates } from "../rules/order.ts";
import { forStaff } from "../texts/staff/index.ts";
import { Coverage, portionOfParcel } from "./coverage.ts";
import { isStranded, type ParcelRow } from "./parcels.ts";
import { expected, requestsOf } from "./requests.ts";
import { hereOf, type LineRow, Taxes } from "./rows.ts";

const Piece = Schema.Struct({
  id: Schema.Int,
  line: Schema.String,
  parcel: Schema.NullOr(Schema.Int),
  coverage: Coverage,
  units: Schema.Int,
  value: Schema.Int,
  taxes: Taxes,
});
export type ReturnedPiece = typeof Piece.Type;
export type Received = Omit<ReturnedPiece, "id" | "parcel"> & { parcel_id: string | null };

const readPieces = rowsOf(Piece);

export const piecesOf = Effect.fnUntraced(function* (inspection: string) {
  const { sql } = yield* Database;
  return yield* readPieces(sql`SELECT x.*,p.number AS parcel FROM shop_return_pieces x
    LEFT JOIN shop_parcels p ON p.id=x.parcel_id WHERE x.inspection=${inspection} ORDER BY x.id`);
});

export const buyerReturns = Effect.fnUntraced(function* (order: string) {
  const { sql } = yield* Database;
  return yield* readPieces(sql`SELECT x.*,p.number AS parcel FROM shop_returns r
    JOIN shop_return_pieces x ON x.inspection=r.id JOIN shop_parcels p ON p.id=x.parcel_id
    WHERE r.order_id=${order} AND r.origin='buyer' ORDER BY x.id`);
});

export const readReturns = rowsOf(
  Schema.Struct({
    id: Schema.String,
    order_id: Schema.String,
    things: ReturnedThings,
    request: Schema.NullOr(Schema.String),
    location: Schema.NullOr(Schema.String),
    amount: Schema.NullOr(Schema.Int),
    at: Schema.Int,
    by: Schema.NullOr(Schema.String),
    origin: Origin,
    revision: Schema.NullOr(Schema.Int),
    resolution: Resolution,
    parcel: Schema.NullOr(Schema.Int),
  }),
);

export const cameBack = (sql: SqlClient, order: string, parcel: number) =>
  sql`SELECT 1 FROM shop_parcels p JOIN shop_return_pieces x ON x.parcel_id=p.id
    JOIN shop_returns r ON r.id=x.inspection WHERE p.order_id=${order}
    AND r.origin='buyer' AND p.number=${parcel}
    UNION ALL SELECT 1 FROM shop_return_requests WHERE order_id=${order}
      AND parcel=${parcel} AND state IN ('pending','approved') LIMIT 1`;

/** A returned parcel can already be on the shelf. Only lost originals are still outstanding. */
export function paidOriginals(parcels: readonly ParcelRow[]) {
  return parcels
    .filter(
      (p): p is ParcelRow & { cash_payment: string; late_delivery_at: number } =>
        p.state === "lost" &&
        p.decided !== null &&
        p.late_delivery_at !== null &&
        p.cash_payment !== null,
    )
    .sort((a, b) => a.late_report - b.late_report);
}

export function recoveredParcels(
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
): ParcelRow[] {
  const late = paidOriginals(parcels).filter((parcel) => parcel.late_cash);
  if (!late.length) return late;
  const spare = new Map(lines.map((line) => [line.id, line.cancelled]));
  return late.filter((parcel) => {
    if (parcel.things.some(({ line, quantity }) => (spare.get(line) ?? 0) < quantity)) return false;
    for (const { line, quantity } of parcel.things)
      spare.set(line, (spare.get(line) ?? 0) - quantity);
    return true;
  });
}

/** A late original can fill a failed replacement, a reserved resend, or units credited earlier. */
export function lateUnits(
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
  original: ParcelRow,
  replacing?: ReadonlyMap<string, number>,
) {
  const claimed = recoveredParcels(lines, parcels).flatMap((parcel) => parcel.things);
  return original.things.map((thing) => {
    const { line } = thing;
    const quantity = thing.quantity - (original.assigned[line] ?? 0);
    const found = lines.find((item) => item.id === line);
    const used = claimed.reduce((sum, item) => (item.line === line ? sum + item.quantity : sum), 0);
    const reserved = Math.min(quantity, found ? hereOf(found) : 0);
    const replacement = Math.min(reserved, replacing?.get(line) ?? 0);
    const ordinary = reserved - replacement;
    const recovered = Math.min(quantity - reserved, (found?.cancelled ?? 0) - used);
    return { ...thing, quantity, ordinary, recovered, replacement };
  });
}

export const afterLateDelivery = Effect.fnUntraced(function* (
  lines: readonly LineRow[],
  late: readonly ParcelRow[],
  returns?: readonly ReturnedPiece[],
) {
  const [first] = late;
  if (!first) return lines;
  const used = returns ?? (yield* buyerReturns(first.order_id));
  return lines.map((line) => {
    const sent = late.reduce(
      (sum, parcel) => sum + (parcel.things.find((thing) => thing.line === line.id)?.quantity ?? 0),
      0,
    );
    if (!sent) return line;
    const returned = used.reduce(
      (sum, piece) =>
        piece.line === line.id && late.some((parcel) => parcel.number === piece.parcel)
          ? sum + piece.units
          : sum,
      0,
    );
    return {
      ...line,
      sent: line.sent + sent,
      cancelled: line.cancelled - sent,
      returned: line.returned + returned,
    };
  });
});

/** A failed parcel counts only the paid units that now fulfil this order. */
export const buyerUnits = (
  state: ParcelRow["state"],
  units: number,
  assigned: number,
  late: boolean,
) => (late || !isStranded({ state }) ? units : assigned);

const shipped = rowsOf(
  Schema.Struct({
    parcel_id: Schema.String,
    parcel: Schema.Int,
    line: Schema.String,
    units: Schema.Int,
    value: Schema.Int,
    coverage: Coverage,
    taxes: Taxes,
    assigned: Schema.Int,
    state: Schema.Literals(parcelStates),
  }),
);

/** Without an explicit parcel, take the oldest outstanding units of each line first. */
export const returnedPieces = Effect.fnUntraced(function* (
  order: string,
  parcel: number | null,
  stranded: boolean,
  request?: string,
) {
  const { sql } = yield* Database;
  const sent = yield* shipped(sql`SELECT p.id AS parcel_id,p.number AS parcel,x.line_id AS line,
      x.units,x.coverage,x.value,x.taxes,x.assigned,p.state
    FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id=p.id
    WHERE p.order_id=${order} AND p.state <> 'packed' AND (${Number(!stranded)} OR p.state IN ('back','lost'))
      AND (${parcel} IS NULL OR p.number=${parcel}) ORDER BY p.number`);
  const used = yield* buyerReturns(order);
  const requests = request || stranded ? [] : yield* requestsOf(order);
  return Effect.fnUntraced(function* (line: string, units: number) {
    const pieces: Received[] = [];
    for (const item of sent) {
      if (item.line !== line) continue;
      const count = buyerUnits(item.state, item.units, item.assigned, stranded);
      if (!count) continue;
      const left = used.reduce<Pool>(
        (pool, one) =>
          one.line === line && one.parcel === item.parcel ? take(pool, one).left : pool,
        drop(item, count).gone,
      );
      const available = left.units - expected(requests, item.parcel, line);
      if (available <= 0) continue;
      const { gone } = drop(left, Math.min(available, units));
      pieces.push({
        line,
        parcel_id: item.parcel_id,
        ...gone,
        coverage: portionOfParcel(item, left, gone),
      });
      units -= gone.units;
      if (!units) return pieces;
    }
    return yield* staffRefusal("condition", forStaff.said("return.tooMany"));
  });
});
