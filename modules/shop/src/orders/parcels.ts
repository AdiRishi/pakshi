import { checkRows, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import { add, type Pool, take } from "../rules/books.ts";
import { parcelStates, reports } from "../rules/order.ts";
import { applyFulfilment } from "../stock/levels.ts";
import { type LineRow, OrderRow, poolHere, poolOut, Taxes, writeHere, writeOut } from "./rows.ts";

/*
 * What leaves of an order leaves in parcels. One that is `packed` hasn't left: it holds a place on the
 * shelf for the buyer who collects, or what was typed for a parcel that staff took back. What is in it is
 * whatever is still here, so only one that has left names its pieces.
 */

const Text = Schema.NullOr(Schema.String);
const Time = Schema.NullOr(Schema.Int);

const ParcelRow = Schema.Struct({
  id: Schema.String,
  order_id: Schema.String,
  /** Its place among the parcels of the order, from 1. */
  number: Schema.Int,
  state: Schema.Literals(parcelStates),
  tracking: Text,
  tracking_url: Text,
  tracking_history: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        tracking: Text,
        trackingUrl: Text,
        changedAt: Schema.Int,
      }),
    ),
  ),
  recipient: Text,
  address: OrderRow.fields.address,
  courier: Text,
  picks: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        item: Schema.String,
        location: Schema.String,
        units: Schema.Int,
      }),
    ),
  ),
  packed_at: Time,
  /** When it left, or when the buyer came for it. */
  sent_at: Time,
  /** The order revision at handover. Taking a parcel back frees its name and keeps its ID. */
  sent_revision: Schema.NullOr(Schema.Int),
  /** What the call that sent it is named, if it has a name. */
  once: Text,
  /** What the courier asks for at the door. `null` if the buyer has paid before. */
  collect: Schema.NullOr(Schema.Int),
  /** The payment in the books, once the courier has the money. */
  cash_payment: Text,
  /** The courier collected this payment after staff cancelled the parcel or order. */
  late_cash: Schema.BooleanFromBit,
  /** What everything in it was worth when it left, with the delivery if it carries it. */
  value: Schema.Int,
  /** When the buyer got an email about it. */
  told_at: Time,
  /** When staff or the courier said what became of it. */
  reported_at: Time,
  /** When somebody in the shop said what of it can be sold. Only for one that is back. */
  looked_at: Time,
  /** When it arrived after all, until staff have seen that. They had decided about it before. */
  arrived_at: Time,
  late_delivery_at: Time,
  /** Reception order, even when two delivery scans have the same timestamp. */
  late_report: Schema.Int,
  observations: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        state: Schema.Literals(reports),
        at: Schema.Int,
        receivedAt: Schema.Int,
        applied: Schema.BooleanFromBit,
      }),
    ),
  ),
  /** What staff decided about one that is back or lost. */
  decided: Schema.NullOr(Schema.Literals(["again", "cancelled"])),
  /** Paid units that now fulfil the order while other replacements are still out. */
  assigned: Schema.fromJsonString(Schema.Record(Schema.String, Schema.Int)),
  /** Units per line previously credited, now delivered alongside an ordinary reservation. */
  recovered: Schema.fromJsonString(Schema.Record(Schema.String, Schema.Int)),
  things: Schema.fromJsonString(
    Schema.Array(Schema.Struct({ line: Schema.String, quantity: Schema.Int, unfit: Schema.Int })),
  ),
});
export type ParcelRow = typeof ParcelRow.Type;
const checkParcels = checkRows(ParcelRow);

/** The parcels of some orders by the ID of the order, in the order in which they were made. */
export const parcelsOf = Effect.fnUntraced(function* (orders: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* sql<object>`SELECT p.*,
      CASE WHEN p.late_delivery_at IS NULL THEN 0 ELSE (
        SELECT max(r.rowid) FROM shop_parcel_reports r
        WHERE r.parcel_id = p.id AND r.applied AND r.state = 'delivered'
      ) END AS late_report,
      (SELECT json_group_object(line_id, assigned) FROM shop_parcel_lines
        WHERE parcel_id = p.id AND assigned > 0) AS assigned,
      (SELECT json_group_object(line_id, recovered) FROM shop_parcel_lines
        WHERE parcel_id = p.id AND recovered > 0) AS recovered,
      (SELECT json_group_array(json_object('line', x.line_id,
      'quantity', x.units, 'unfit', x.unfit) ORDER BY l.position) FROM shop_parcel_lines x
        JOIN shop_order_lines l ON l.id = x.line_id AND l.kind = 'item'
      WHERE x.parcel_id = p.id) AS things,
      (SELECT json_group_array(json_object('item', s.item, 'location', s.location, 'units', s.units)
        ORDER BY s.item, s.location) FROM shop_parcel_stock s WHERE s.parcel = p.id) AS picks,
      (SELECT json_group_array(json_object('state', r.state, 'at', r.at, 'receivedAt', r.received_at,
        'applied', r.applied) ORDER BY r.rowid) FROM shop_parcel_reports r WHERE r.parcel_id = p.id) AS observations,
      (SELECT coalesce(sum(value), 0) FROM shop_parcel_lines WHERE parcel_id = p.id) AS value
    FROM json_each(${JSON.stringify(orders)}) wanted
      JOIN shop_parcels p ON p.order_id = wanted.value ORDER BY p.order_id, p.number`;
  return Map.groupBy(yield* checkParcels(rows), (parcel) => parcel.order_id);
});

export const parcelById = Effect.fnUntraced(function* (order: string, id: string) {
  return (yield* parcelsOf([order])).get(order)?.find((parcel) => parcel.id === id) ?? null;
});

/** What is true of the parcels that wait for staff, in the words of their index. */
export const parcelsThatWait = `(arrived_at IS NOT NULL OR (state IN ('back', 'lost') AND decided IS NULL)
  OR (state = 'back' AND looked_at IS NULL))`;

/** One that has left the shop. */
export const hasLeft = ({ state }: ParcelRow) => state !== "packed";
/** One that didn't reach the buyer and won't. */
export const isStranded = ({ state }: Pick<ParcelRow, "state">) =>
  state === "back" || state === "lost";
/** One that the buyer has, or that is on its way to them. */
export const isOut = (parcel: ParcelRow) => hasLeft(parcel) && !isStranded(parcel);

const checkPieces = checkRows(
  Schema.Struct({
    line_id: Schema.String,
    units: Schema.Int,
    recovered: Schema.Int,
    value: Schema.Int,
    taxes: Taxes,
  }),
);

type Move = (line: LineRow, pieces: Pool) => { readonly here: Pool; readonly out: Pool };
/** It is on its way to the buyer again, after a report that was wrong. */
const outAgain: Move = (line, pieces) => {
  const { gone, left } = take(poolHere(line), pieces);
  return { here: left, out: add(poolOut(line), gone) };
};
/** It didn't reach the buyer, so all that it carried is in the shop's pool again. */
const back: Move = (line, pieces) => {
  const { gone, left } = take(poolOut(line), pieces);
  return { here: add(poolHere(line), gone), out: left };
};
/** It came back, and its order is over. */
const ended: Move = (line, pieces) => ({
  here: poolHere(line),
  out: take(poolOut(line), pieces).left,
});

export const parcelPieces = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const rows =
    yield* sql<object>`SELECT line_id, units, recovered, value, taxes FROM shop_parcel_lines
    WHERE parcel_id = ${id}`;
  return yield* checkPieces(rows);
});

/** Moves the value of what a parcel carries, the delivery as well, from one pool of its lines to the other. */
export const moveValues = Effect.fnUntraced(function* (
  { id }: ParcelRow,
  lines: readonly LineRow[],
  move: Move,
) {
  const { sql } = yield* Database;
  return (yield* parcelPieces(id)).flatMap(({ line_id, ...pieces }) => {
    const line = lines.find((one) => one.id === line_id);
    if (!line) return [];
    const { here, out } = move(line, pieces);
    return [
      sql<object>`UPDATE shop_order_lines SET ${sql.update({ ...writeHere(here), ...writeOut(out) })}
        WHERE id = ${line_id}`,
    ];
  });
});
export const moves = { outAgain, back, ended };

/** The lines with what is in a parcel of each. */
export const linesIn = ({ things }: ParcelRow, lines: readonly LineRow[]) =>
  lines.flatMap((line) => {
    const quantity = things.find((one) => one.line === line.id)?.quantity ?? 0;
    return quantity > 0 ? [{ ...line, quantity }] : [];
  });

export const countLines = (sql: SqlClient, order: string) =>
  sql<object>`UPDATE shop_order_lines SET (sent, stranded) = (SELECT
        coalesce(sum(iif(p.state IN ('back', 'lost'), x.assigned, x.units)), 0),
        coalesce(sum(x.units) FILTER (WHERE p.state IN ('back', 'lost') AND p.decided IS NULL), 0)
      FROM shop_parcels p JOIN shop_parcel_lines x ON x.parcel_id = p.id
      WHERE p.order_id = ${order} AND x.line_id = shop_order_lines.id)
    WHERE order_id = ${order}`;

/**
 * Works out again what follows from the parcels: how many pieces of each line are out, how many wait for
 * a decision and how many are still to be sent, and how far the whole order is. It follows, in the same batch, whatever changes the
 * order, its parcels or its lines.
 */
export const countParcels = (
  sql: SqlClient,
  order: string,
  departing?: string,
): readonly Statement<object>[] => [
  countLines(sql, order),
  sql<object>`UPDATE shop_order_lines SET to_send = iif(kind = 'item' AND EXISTS (
      SELECT 1 FROM shop_orders WHERE id = ${order} AND status = 'placed'),
      quantity - cancelled - sent - stranded, 0) WHERE order_id = ${order}`,
  ...applyFulfilment(sql, order, departing),
  sql<object>`UPDATE shop_orders SET fulfilment_state = CASE
      WHEN NOT EXISTS (SELECT 1 FROM shop_order_lines WHERE order_id = ${order}
          AND kind = 'item' AND sent + stranded > 0)
        THEN iif(EXISTS (SELECT 1 FROM shop_parcels WHERE order_id = ${order} AND state = 'packed'),
          'packed', 'unsent')
      WHEN EXISTS (SELECT 1 FROM shop_order_lines WHERE order_id = ${order} AND to_send > 0)
        THEN 'part_sent'
      WHEN EXISTS (SELECT 1 FROM shop_order_lines WHERE order_id = ${order} AND kind = 'item'
          AND stranded > 0)
        THEN 'stranded'
      WHEN EXISTS (SELECT 1 FROM shop_parcels WHERE order_id = ${order}
          AND state IN ('sent', 'refused'))
        THEN 'sent'
      ELSE 'delivered' END WHERE id = ${order}`,
];
