import type { InputOf } from "@repo/module/contract";
import { Call, Database, Events, hash, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { orders } from "../contract/orders.ts";
import { bookingById, markOf, refused, waitingLabels } from "../couriers/rows.ts";
import { aboutCourier } from "../couriers/show.ts";
import { cashFor, ridesAlong } from "../orders/cash.ts";
import {
  countParcels,
  hasLeft,
  moves,
  moveValues,
  parcelById,
  parcelsOf,
} from "../orders/parcels.ts";
import { followMoney } from "../orders/paying.ts";
import { checkChosen, packableFor, samePieces, unitsOf } from "../orders/pieces.ts";
import { fillReservations } from "../orders/replacements.ts";
import { cameBack } from "../orders/returned.ts";
import {
  hereOf,
  itemsIn,
  type LineRow,
  linesOf,
  poolHere,
  poolOut,
  writeAddress,
  writeHere,
  writeOut,
  writeTaxes,
} from "../orders/rows.ts";
import { emailBuyer } from "../orders/tell-buyer.ts";
import { add, drop } from "../rules/books.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { revertPick } from "../stock/levels.ts";
import { forStaff } from "../texts/staff/index.ts";
import { hasStatus } from "./list.ts";
import { onlyIf, releasedOrder, refuseWith, saveOnce } from "./refuse.ts";

/** Checks that somebody paid an order, and that it reaches its buyer in this way. */
const orderThat = Effect.fnUntraced(function* (way: "is sent" | "is collected", id: string) {
  const order = yield* releasedOrder(id);
  const { collects } = order;
  if (collects) {
    const missing = yield* missingOf([id]);
    if ((yield* linesOfOrder(id)).some((line) => notHere(missing(line)) > 0))
      return yield* staffRefusal("condition", forStaff.said("stock.notHere"));
  }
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
  readonly recipient?: string | null;
  readonly address?: string | null;
  readonly courier?: string | null;
  readonly packed_at?: number;
  readonly sent_at?: number;
  readonly sent_revision?: number;
  readonly tracking?: string | null;
  readonly tracking_url?: string | null;
  readonly once?: string | null;
  readonly collect?: number | null;
}
/** Pieces of lines. */
type Pieces = readonly { readonly line: string; readonly quantity: number }[];

/**
 * The next parcel of an order: the one that is packed, or a new one. It gives its ID, and the statements
 * that change it and put these pieces into it. They stop if a colleague sent some of them meanwhile.
 */
const nextParcel = Effect.fnUntraced(function* (order: string, change: Change, pieces: Pieces) {
  const lines = yield* linesOfOrder(order);
  // The first parcel carries the delivery, which is on nobody's shelf.
  const rides = pieces.length ? lines.filter(ridesAlong) : [];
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
    ...lines.flatMap((line) => {
      const units = rides.includes(line) ? line.quantity : unitsOf(pieces, line.id);
      if (units === 0 || units > hereOf(line)) return [];
      const { gone, left } = drop(poolHere(line), units);
      const { value } = gone;
      const row = { parcel_id: id, line_id: line.id, units, value, taxes: writeTaxes(gone.taxes) };
      const now = { ...writeHere(left), ...writeOut(add(poolOut(line), gone)) };
      return [
        sql<object>`INSERT INTO shop_parcel_lines ${sql.insert(row)}`,
        sql<object>`UPDATE shop_order_lines SET ${sql.update(now)} WHERE id = ${line.id}`,
      ];
    }),
    ...countParcels(sql, order, change.state === "packed" ? undefined : id),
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
  revision,
  checkSlip,
  tracking,
  canTakeBack,
}: InputOf<typeof orders, "send">) {
  const { sql } = yield* Database;
  const order = yield* orderThat("is sent", id);
  const lines = yield* linesOfOrder(id);
  const packable = yield* packableFor(id);
  const wanted = items ?? pieces(lines, packable);
  const parcels = (yield* parcelsOf([id])).get(id);
  const before = parcels?.find((one) => once !== undefined && one.once === once);
  if (before) {
    // Nobody may hear that something left if it is still here.
    const original = before.tracking_history[0];
    const initial = original
      ? (original.tracking ?? original.trackingUrl)
      : (before.tracking ?? before.tracking_url);
    const matches = before.courier !== null || (tracking?.trim() || null) === initial;
    const isRepeated = matches && (items ? samePieces(items, before.things) : !wanted.length);
    if (hasLeft(before) && isRepeated) return { parcel: before.id };
    return yield* staffRefusal("condition", forStaff.said("order.once", { once: once ?? "" }));
  }
  if (revision !== undefined && revision !== order.revision)
    return yield* refused(forStaff.said("order.changed"));
  const booking = once ? yield* bookingById(once) : null;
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
    if (!once || !items || checkSlip || !unanswered)
      return yield* refused(forStaff.said("courier.waits"));
  }
  if (
    (!items || checkSlip) &&
    lines.some((line) => line.on_slip !== null && line.on_slip !== unitsOf(wanted, line.id))
  )
    return yield* staffRefusal("condition", forStaff.said("order.slipChanged"));
  if (items) yield* checkChosen(items, lines, packable);
  if (!wanted.length) {
    const isDone = !lines.some((line) => hereOf(line) > 0);
    const why = forStaff.said(isDone ? "order.changed" : "order.allMissing");
    return yield* staffRefusal("condition", why);
  }
  const at = yield* Clock.currentTimeMillis;
  const collect = cashFor(order, lines, parcels ?? [], (line) =>
    ridesAlong(line) ? line.quantity : unitsOf(wanted, line.id),
  );
  const delivery = booking
    ? {
        courier: (yield* aboutCourier(booking.courier)).title,
        tracking: booking.tracking,
        tracking_url: booking.tracking_url,
      }
    : { courier: null, ...(yield* readTracking(tracking)) };
  const change = {
    state: "sent",
    sent_at: at,
    sent_revision: order.revision,
    once: once ?? null,
    collect,
    recipient: order.name,
    address: order.address && writeAddress(order.address),
    ...delivery,
  } as const;
  const parcel = yield* nextParcel(id, change, wanted);
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_send", "part_sent")),
    ...parcel.statements,
    sql`UPDATE shop_order_lines SET on_slip = NULL WHERE order_id = ${id} AND on_slip IS NOT NULL`,
    ...(booking
      ? [sql`UPDATE shop_bookings SET parcel = ${parcel.number} WHERE id = ${booking.id}`]
      : []),
    yield* emailBuyer(id, { about: "sent", parcel: parcel.id }, { canTakeBack }),
    ...(yield* (yield* Events).save("order.sent", {
      orderId: id,
      parcel: parcel.number,
      items: wanted,
    })),
  ]);
  return { parcel: parcel.id };
}, transaction);

const noParcel = staffRefusal("not_found", forStaff.said("order.noParcel"));

export const correctSent = Effect.fn("orders.correctTracking")(function* ({
  id,
  parcel,
  tracking,
  tellBuyer,
  once,
}: InputOf<typeof orders, "correct_tracking">) {
  const { sql } = yield* Database;
  const typed = yield* readTracking(tracking);
  const found = yield* parcelById(id, parcel);
  if (!found) return yield* noParcel;
  if (found.state !== "sent") return yield* refused(forStaff.said("order.changed"));
  const changed = found.tracking !== typed.tracking || found.tracking_url !== typed.tracking_url;
  if (changed) {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`UPDATE shop_parcels SET ${sql.update(typed)},
      tracking_history = json_insert(tracking_history, '$[#]', json_object(
        'tracking', tracking, 'trackingUrl', tracking_url, 'changedAt', ${now}))
      WHERE id = ${parcel}`;
  }
  if (tellBuyer) {
    const version = found.tracking_history.length + Number(changed);
    const retry = once ?? (yield* Call).run;
    const options =
      retry === null
        ? {}
        : {
            mail: yield* hash(
              "tracking",
              parcel,
              String(found.sent_revision),
              String(version),
              once === undefined ? "run" : "once",
              retry,
            ),
          };
    yield* yield* emailBuyer(id, { about: "sent", parcel }, options);
  }
}, transaction);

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
  const parcels = (yield* parcelsOf([id])).get(id) ?? [];
  const found = parcels.find((one) => one.id === parcel);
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
    !parcels.some(({ state }) => state === "packed");
  yield* saveOnce([
    yield* onlyIf(
      id,
      sql`status = 'placed' AND EXISTS (SELECT 1 FROM shop_parcels
        WHERE id = ${parcel} AND state = ${stateBefore[from]})`,
    ),
    refuse(forStaff.said("order.cameBack"), cameBack(sql, id, found.number)),
    ...(yield* moveValues(found, yield* linesOfOrder(id), moves.back)),
    ...(booking ? [sql`UPDATE shop_bookings SET parcel = NULL WHERE id = ${booking.id}`] : []),
    ...revertPick(sql, parcel),
    sql`DELETE FROM shop_parcel_lines WHERE parcel_id = ${parcel}`,
    staysPacked
      ? // Its name goes too, because whoever sends it again means it.
        sql`UPDATE shop_parcels SET state = 'packed', sent_at = NULL, sent_revision = NULL, once = NULL,
          collect = NULL, recipient = NULL, address = NULL, courier = NULL, tracking_history = '[]',
          tracking = ${booking ? null : found.tracking}, tracking_url = ${booking ? null : found.tracking_url}
          WHERE id = ${parcel}`
      : sql`DELETE FROM shop_parcels WHERE id = ${parcel}`,
    ...countParcels(sql, id),
    ...(yield* (yield* Events).save("order.reverted", { orderId: id, parcel: found.number, from })),
  ]);
  if (from === "sent" && found.collect !== null) yield* fillReservations(parcels, found);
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
    yield* emailBuyer(id, { about: "ready", parcel: parcel.id }, { canTakeBack }),
    ...(yield* (yield* Events).save("order.ready", { orderId: id })),
  ]);
  return { parcel: parcel.id };
}, transaction);

export const markCollected = Effect.fn("orders.collected")(function* ({
  id,
}: InputOf<typeof orders, "collected">) {
  const { sql } = yield* Database;
  const order = yield* orderThat("is collected", id);
  const at = yield* Clock.currentTimeMillis;
  const all = pieces(yield* linesOfOrder(id), hereOf);
  const parcel = yield* nextParcel(
    id,
    { state: "delivered", sent_at: at, recipient: order.name },
    all,
  );
  yield* saveOnce([
    yield* onlyIf(id, hasStatus(sql, "to_collect", "ready")),
    ...parcel.statements,
    ...(yield* (yield* Events).save("order.collected", { orderId: id })),
  ]);
}, transaction);
