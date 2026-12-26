import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { bookingById, markOf, refused, waitingLabels } from "../couriers/rows.ts";
import { countParcels, hasLeft, parcelById, parcelsOf } from "../orders/parcels.ts";
import { followMoney } from "../orders/paying.ts";
import { checkChosen, samePieces } from "../orders/pieces.ts";
import { hereOf, itemsIn, type LineRow, linesOf } from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { missingOf } from "./missing.ts";
import { onlyIf, paidOrder, refuseWith, saveOnce } from "./refuse.ts";

/** Checks that somebody paid an order, and that it reaches its buyer in this way. */
const orderThat = Effect.fnUntraced(function* (way: "is sent" | "is collected", id: string) {
  const order = yield* paidOrder(id);
  const { collects } = order;
  if (collects === (way === "is collected")) return order;
  const why = forStaff.said(collects ? "order.isCollected" : "order.isSent");
  return yield* staffRefusal("condition", why);
});

/** What staff typed, scanned or pasted: a number of the courier, or a link. */
const readTracking = Effect.fnUntraced(function* (typed: string | null) {
  const text = typed?.trim() || null;
  if (text === null) return { tracking: null, tracking_url: null };
  // Two cells of a table have a tab between them.
  const isOne = !/\p{Cc}/u.test(text);
  if (isOne && /^https?:$/u.test(URL.parse(text)?.protocol ?? ""))
    return { tracking: null, tracking_url: text };
  // No courier has these in a number, so it is a part of a link.
  if (isOne && text.length <= 60 && !/[/.:]/u.test(text))
    return { tracking: text, tracking_url: null };
  return yield* staffRefusal("invalid", forStaff.said("order.tracking"), { fields: ["tracking"] });
});

interface Change {
  readonly state: "packed" | "sent" | "delivered";
  readonly packed_at?: number;
  readonly sent_at?: number;
  readonly tracking?: string | null;
  readonly tracking_url?: string | null;
  readonly once?: string | null;
}
/** Pieces of lines. */
type Pieces = readonly { readonly line: string; readonly quantity: number }[];

/**
 * The next parcel of an order: the one that is packed, or a new one. It gives its ID, and the statements
 * that change it and put these pieces into it. They stop if a colleague sent some of them meanwhile.
 */
const nextParcel = Effect.fnUntraced(function* (order: string, change: Change, pieces: Pieces) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const all = (yield* parcelsOf([order])).get(order) ?? [];
  const packed = all.find(({ state }) => state === "packed");
  const id = packed?.id ?? crypto.randomUUID();
  const number = packed?.number ?? Math.max(0, ...all.map((parcel) => parcel.number)) + 1;
  const list = JSON.stringify(pieces.map(({ line, quantity }) => [line, quantity]));
  const taken = sql`SELECT value ->> 0 AS line_id, sum(value ->> 1) AS units
    FROM json_each(${list}) GROUP BY 1`;
  const changed = forStaff.said("order.changed");
  const statements = [
    refuse(changed, sql`SELECT 1 FROM shop_parcels WHERE id = ${id} AND state <> 'packed'`),
    refuse(
      changed,
      sql`SELECT 1 FROM (${taken}) t LEFT JOIN shop_order_lines l
          ON l.id = t.line_id AND l.order_id = ${order} AND l.kind = 'item'
        WHERE l.id IS NULL OR l.quantity - l.cancelled - l.sent < t.units`,
    ),
    sql<object>`INSERT INTO shop_parcels ${sql.insert({ id, order_id: order, number, ...change })}
      ON CONFLICT (id) DO UPDATE SET ${sql.update({ ...change })}`,
    sql<object>`INSERT INTO shop_parcel_lines (parcel_id, line_id, units)
      SELECT ${id}, line_id, units FROM (${taken})`,
    ...countParcels(sql, order),
  ];
  return { id, number, statements };
});

/** So many of each line, without those that have none. */
const pieces = (lines: readonly LineRow[], of: (line: LineRow) => number): Pieces =>
  itemsIn(lines)
    .map((line) => ({ line: line.id, quantity: of(line) }))
    .filter(({ quantity }) => quantity > 0);

const linesOfOrder = Effect.fnUntraced(function* (id: string) {
  return (yield* linesOf([id])).get(id) ?? [];
});

export const markSent = Effect.fn("orders.send")(function* ({
  id,
  items,
  once,
  tracking,
  canTakeBack,
}: InputOf<typeof orders, "send">) {
  const { sql } = yield* Database;
  const typed = yield* readTracking(tracking);
  const order = yield* orderThat("is sent", id);
  const lines = yield* linesOfOrder(id);
  const missing = yield* missingOf([id]);
  const wanted = items ?? pieces(lines, (line) => hereOf(line) - missing(line));
  const parcels = (yield* parcelsOf([id])).get(id);
  const before = parcels?.find((one) => once !== undefined && one.once === once);
  if (before) {
    // Nobody may hear that something left if it is still here.
    const isRepeated = items ? samePieces(items, before.things) : !wanted.length;
    if (hasLeft(before) && isRepeated) return { parcel: before.id };
    return yield* staffRefusal("condition", forStaff.said("order.once", { once: once ?? "" }));
  }
  const booking = once && (yield* bookingById(once));
  if (booking) {
    if (
      booking.order_id !== id ||
      booking.state !== "booked" ||
      booking.parcel !== null ||
      !booking.items ||
      !samePieces(wanted, booking.items)
    )
      return yield* refused(forStaff.said("order.changed"));
    if (booking.address !== (yield* markOf(order)))
      return yield* refused(forStaff.said("courier.old"));
  } else if ((yield* waitingLabels([id])).has(id)) {
    // After an hour a packer can check with the courier and send by hand. Bulk sending never can.
    const [unanswered] = yield* sql`SELECT 1 FROM shop_bookings
      WHERE order_id = ${id} AND state = 'asked' AND at < ${(yield* Clock.currentTimeMillis) - 60 * 60_000}`;
    if (!once || !items || !unanswered) return yield* refused(forStaff.said("courier.waits"));
  }
  if (items) yield* checkChosen(items, lines);
  if (!wanted.length) {
    const isDone = !lines.some((line) => hereOf(line) > 0);
    const why = forStaff.said(isDone ? "order.changed" : "order.allMissing");
    return yield* staffRefusal("condition", why);
  }
  const at = yield* Clock.currentTimeMillis;
  const parcel = yield* nextParcel(
    id,
    { state: "sent", sent_at: at, once: once ?? null, ...typed },
    wanted,
  );
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_send", "part_sent")),
    ...parcel.statements,
    ...(booking
      ? [sql`UPDATE shop_bookings SET parcel = ${parcel.number} WHERE id = ${booking.id}`]
      : []),
    yield* emailBuyer(id, { about: "sent", parcel: parcel.id }, canTakeBack),
  ]);
  return { parcel: parcel.id };
}, transaction);

const noParcel = staffRefusal("not_found", forStaff.said("order.noParcel"));

export const correctSent = Effect.fn("orders.correctTracking")(function* ({
  id,
  parcel,
  tracking,
  tellBuyer,
}: InputOf<typeof orders, "correct_tracking">) {
  const { sql } = yield* Database;
  const typed = yield* readTracking(tracking);
  if (!(yield* parcelById(id, parcel))) return yield* noParcel;
  yield* saveOnce([
    yield* onlyIf(
      id,
      sql`EXISTS (SELECT 1 FROM shop_parcels WHERE id = ${parcel} AND state = 'sent')`,
    ),
    sql`UPDATE shop_parcels SET ${sql.update(typed)} WHERE id = ${parcel}`,
    ...(tellBuyer ? [yield* emailBuyer(id, { about: "sent", parcel })] : []),
  ]);
});

const stateBefore = { ready: "packed", sent: "sent", collected: "delivered" } as const;

/**
 * Tracking that staff typed stays for corrections. A courier number belongs to the label. If
 * staff have found out meanwhile that nobody paid, the order waits for its money, because it is here again.
 */
export const stepBack = Effect.fn("orders.stepBack")(function* ({
  id,
  parcel,
  from,
}: InputOf<typeof orders, "step_back">) {
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const found = yield* parcelById(id, parcel);
  if (!found) return yield* noParcel;
  const booking = found.once && (yield* bookingById(found.once));
  if (booking) {
    if (booking.said && booking.said.state !== "waiting")
      return yield* refused(forStaff.said("courier.used"));
    if ((yield* waitingLabels([id])).has(id)) return yield* refused(forStaff.said("courier.waits"));
  }
  // One that the courier delivered has a report, which a later one corrects.
  if (from === "collected") yield* orderThat("is collected", id);
  // A parcel that is ready again was ready before the buyer collected it. One that is sent keeps its
  // number, unless another one waits already.
  const staysPacked =
    from !== "ready" &&
    (from === "sent" || found.packed_at !== null) &&
    !(yield* parcelsOf([id])).get(id)?.some(({ state }) => state === "packed");
  yield* saveOnce([
    yield* onlyIf(
      id,
      sql`status = 'placed' AND EXISTS (SELECT 1 FROM shop_parcels
        WHERE id = ${parcel} AND state = ${stateBefore[from]})`,
    ),
    refuse(
      forStaff.said("order.cameBack"),
      sql`SELECT 1 FROM shop_order_lines l JOIN shop_parcel_lines x ON x.line_id = l.id
        WHERE x.parcel_id = ${parcel} AND l.returned > l.sent - x.units`,
    ),
    ...(booking ? [sql`UPDATE shop_bookings SET parcel = NULL WHERE id = ${booking.id}`] : []),
    sql`DELETE FROM shop_parcel_lines WHERE parcel_id = ${parcel}`,
    staysPacked
      ? // Its name goes too, because whoever sends it again means it.
        sql`UPDATE shop_parcels SET state = 'packed', sent_at = NULL, once = NULL,
          tracking = ${booking ? null : found.tracking}, tracking_url = ${booking ? null : found.tracking_url}
          WHERE id = ${parcel}`
      : sql`DELETE FROM shop_parcels WHERE id = ${parcel}`,
    ...countParcels(sql, id),
  ]);
  yield* followMoney({ order: id });
}, transaction);

export const markReady = Effect.fn("orders.ready")(function* ({
  id,
  canTakeBack,
}: InputOf<typeof orders, "ready">) {
  const { sql } = yield* Database;
  yield* orderThat("is collected", id);
  const at = yield* Clock.currentTimeMillis;
  const parcel = yield* nextParcel(id, { state: "packed", packed_at: at }, []);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_collect")),
    ...parcel.statements,
    yield* emailBuyer(id, { about: "ready", parcel: parcel.id }, canTakeBack),
  ]);
  return { parcel: parcel.id };
});

export const markCollected = Effect.fn("orders.collected")(function* ({
  id,
}: InputOf<typeof orders, "collected">) {
  const { sql } = yield* Database;
  yield* orderThat("is collected", id);
  const at = yield* Clock.currentTimeMillis;
  const all = pieces(yield* linesOfOrder(id), hereOf);
  const parcel = yield* nextParcel(id, { state: "delivered", sent_at: at }, all);
  yield* saveOnce([yield* onlyIf(id, hasStatus(sql, "to_collect", "ready")), ...parcel.statements]);
});
