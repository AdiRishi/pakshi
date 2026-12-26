import { wireMoney, type WireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, Events, rowsOf, staffRefusal, transaction } from "@repo/module/runtime";
import { startRefund } from "@repo/payments";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { type orders, type OrderShown, ReturnedThings } from "../contract/orders.ts";
import { refuseWhileOut } from "../orders/cash.ts";
import { countParcels, type ParcelRow, parcelsOf } from "../orders/parcels.ts";
import { followMoney } from "../orders/paying.ts";
import {
  hereOf,
  isReleased,
  itemsIn,
  type LineRow,
  linesOf,
  type OrderRow,
  poolHere,
  poolOut,
  type ReleasedOrder,
  withBuyer,
  writeHere,
  writeOut,
} from "../orders/rows.ts";
import { drop } from "../rules/books.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { giveBack } from "../stock/change.ts";
import { forStaff } from "../texts/staff/index.ts";
import { releasedOrder, refuseWith, saveOnce } from "./refuse.ts";
import { checkUndecided, ifStill, parcelToReport } from "./report.ts";

export const readReturns = rowsOf(
  Schema.Struct({
    order_id: Schema.String,
    things: ReturnedThings,
    amount: Schema.NullOr(Schema.Int),
    at: Schema.Int,
    by: Schema.NullOr(Schema.String),
    never_left: Schema.BooleanFromBit,
    parcel: Schema.NullOr(Schema.Int),
  }),
);

type Things = InputOf<typeof orders, "take_back">["things"];
/** What comes back or is left out, and where it was. */
interface Taken {
  readonly from: InputOf<typeof orders, "take_back">["from"] | ParcelRow;
  readonly things: Things;
}
/** Pieces that the buyer gave back. All others never reached them, so they are cancelled. */
const isReturned = ({ from }: Taken) => from === "buyer";

/** How many of a line come back, also if some go on the shelf and others don't. */
const unitsOf = (things: Things, line: string) =>
  things.reduce((sum, one) => sum + (one.line === line ? one.quantity : 0), 0);

/** Only a buyer who paid in advance can get a refund for goods that never reached them. */
export const canRefundUnsent = (order: OrderRow) => order.pay_by === "online";

/** What the buyer paid for some things of an order that are still theirs. */
export const priceThings = Effect.fnUntraced(function* ({
  id,
  from,
  things,
}: InputOf<typeof orders, "price_of">) {
  const order = yield* releasedOrder(id);
  const { currency } = order;
  if (from === "shelf" && !canRefundUnsent(order)) return wireMoney(0, currency);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const minorUnits = lines.reduce((sum, line) => {
    const pool = from === "buyer" ? poolOut(line) : poolHere(line);
    return sum + drop(pool, Math.min(unitsOf(things, line.id), pool.units)).gone.value;
  }, 0);
  return wireMoney(minorUnits, currency);
});

/** What staff can leave out before it is sent. The batch of `takeIn` holds to the same. */
export const canLeaveOut = (
  order: OrderRow,
  lines: readonly LineRow[],
): OrderShown["canLeaveOut"] => {
  const items = itemsIn(lines);
  if (!isReleased(order) || order.status === "cancelled" || !items.some((line) => hereOf(line) > 0))
    return "none";
  return items.some(({ sent }) => sent > 0) ? "all" : "some";
};

const writeThings = Schema.encodeSync(ReturnedThings);

/**
 * Whether these things came back already, because the answer to the same click got lost. Whoever
 * chose something else since then hears that the first try worked.
 */
const isTakenIn = Effect.fnUntraced(function* (
  id: string,
  once: string,
  taken: Taken,
  amount: number | null,
) {
  const { sql } = yield* Database;
  const [saved] = yield* readReturns(sql`SELECT * FROM shop_returns WHERE id = ${once}`);
  if (!saved) return false;
  if (
    saved.order_id === id &&
    saved.amount === amount &&
    saved.never_left === (taken.from === "shelf") &&
    saved.parcel === (typeof taken.from === "string" ? null : taken.from.number) &&
    Equal.equals(saved.things, taken.things)
  )
    return true;
  return yield* staffRefusal("condition", forStaff.said("return.doneBefore"));
});

/** Everything that changes in the shop when things come back or are left out, for one batch. */
const takeIn = Effect.fnUntraced(function* (
  { id, status, pay_by: pays }: ReleasedOrder,
  once: string,
  taken: Taken,
  amount: number | null,
) {
  const { from, things } = taken;
  const parcel = typeof from === "string" ? null : from;
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const { staff } = yield* Call;
  if (status === "cancelled" && from === "shelf")
    return yield* staffRefusal("condition", forStaff.said("return.stockBack"));
  if (parcel) yield* checkUndecided(parcel);
  const parcels = pays === "cash" ? ((yield* parcelsOf([id])).get(id) ?? []) : [];
  if (isReturned(taken)) yield* refuseWhileOut(parcels);
  const lines = new Map(((yield* linesOf([id])).get(id) ?? []).map((line) => [line.id, line]));
  const counter = sql(isReturned(taken) ? "returned" : "cancelled");
  const mostOf = (line: LineRow) =>
    parcel ? line.stranded : isReturned(taken) ? withBuyer(line) : hereOf(line);
  const shortage = from === "shelf" ? yield* missingOf([id]) : null;
  const statements: Statement<object>[] = [];
  for (const [line, some] of Map.groupBy(things, (thing) => thing.line)) {
    const found = lines.get(line);
    const units = unitsOf(some, line);
    if (!found || units > mostOf(found))
      return yield* staffRefusal("condition", forStaff.said("return.tooMany"));
    const pool = isReturned(taken) ? poolOut(found) : poolHere(found);
    const { left } = drop(pool, units);
    const now = isReturned(taken) ? writeOut(left) : writeHere(left);
    // Cancel unfilled pieces first. They were reserved but cannot have been damaged on the shelf.
    const released = shortage ? Math.min(units, notHere(shortage(found))) : 0;
    const restocked = some.reduce((sum, one) => sum + (one.restock ? one.quantity : 0), 0);
    statements.push(
      // A colleague can take something back at the same moment.
      refuse(
        forStaff.said("order.changed"),
        sql`SELECT 1 FROM shop_order_lines WHERE id = ${line}
          AND (returned <> ${found.returned} OR cancelled <> ${found.cancelled}
            OR sent <> ${found.sent} OR stranded <> ${found.stranded})`,
      ),
      sql<object>`UPDATE shop_order_lines SET ${counter} = ${counter} + ${units},
        ${sql.update(now)}
        WHERE id = ${line}`,
      ...(yield* giveBack([{ variant: found.variant, units: Math.max(released, restocked) }], {
        reason: parcel ? "parcel" : from === "shelf" ? "cancelled" : "returned",
        order: id,
      })),
    );
  }
  // Nobody brings the delivery and the fee any more if none of the things is left to be sent.
  const all = [...lines.values()];
  const waits = itemsIn(all).reduce((sum, line) => sum + hereOf(line) + line.stranded, 0);
  const isLast = !isReturned(taken) && waits === things.reduce((sum, one) => sum + one.quantity, 0);
  if (pays === "cash" && isLast)
    for (const line of all.filter(({ kind, sent }) => kind !== "item" && sent === 0)) {
      const here = poolHere(line);
      statements.push(
        sql<object>`UPDATE shop_order_lines SET ${sql.update(writeHere(drop(here, here.units).left))},
          cancelled = cancelled + ${here.units} WHERE id = ${line.id}`,
      );
    }
  return [
    sql<object>`INSERT INTO shop_returns ${sql.insert({
      id: once,
      order_id: id,
      things: writeThings(things),
      amount,
      at: yield* Clock.currentTimeMillis,
      by: staff?.name ?? null,
      never_left: from === "shelf" ? 1 : 0,
      parcel: parcel?.number ?? null,
    })}`,
    ...(parcel
      ? [
          yield* ifStill(parcel),
          sql<object>`UPDATE shop_parcels SET decided = 'cancelled' WHERE id = ${parcel.id}`,
        ]
      : []),
    ...statements,
    ...countParcels(sql, id),
    ...(yield* (yield* Events).save("order.returned", {
      orderId: id,
      from: typeof from === "string" ? from : "parcel",
      parcel: parcel?.number ?? null,
      things,
    })),
    refuse(
      forStaff.said("return.all"),
      sql`SELECT 1 FROM shop_orders o WHERE o.id = ${id} AND o.status = 'placed'
        AND NOT EXISTS (SELECT 1 FROM shop_order_lines l WHERE l.order_id = o.id
          AND l.kind = 'item' AND l.cancelled < l.quantity)`,
    ),
  ];
});

const takeBackOnly = Effect.fnUntraced(function* (id: string, once: string, taken: Taken) {
  if (yield* isTakenIn(id, once, taken, null)) return;
  yield* saveOnce(yield* takeIn(yield* releasedOrder(id), once, taken, null), "shop_returns.");
  // It costs less now, so what has come at the door can be all of it.
  yield* followMoney({ order: id });
}, transaction);

const refundToo = Effect.fnUntraced(function* (
  id: string,
  once: string,
  taken: Taken,
  { $money: [minorUnits, currency] }: WireMoney,
) {
  const order = yield* releasedOrder(id);
  if (!isReturned(taken) && !canRefundUnsent(order))
    return yield* staffRefusal("condition", forStaff.said("return.unpaid"));
  if (minorUnits <= 0 || currency !== order.currency || order.payment_id === null)
    return yield* staffRefusal(
      "invalid",
      forStaff.said("return.amount", { currency: order.currency }),
    );
  if (yield* isTakenIn(id, once, taken, minorUnits)) return;
  const { staff } = yield* Call;
  yield* startRefund({
    target: { payment: order.payment_id },
    amount: { minorUnits, currency },
    keep: true,
    once: `shop:${once}`,
    cause: staff ? { _tag: "staff", name: staff.name } : { _tag: "site" },
    also: yield* takeIn(order, once, taken, minorUnits),
  });
});

export const takeBack = Effect.fn("orders.takeBack")(function* ({
  id,
  once,
  ...taken
}: InputOf<typeof orders, "take_back">) {
  yield* takeBackOnly(id, once, taken);
});

export const takeBackAndRefund = Effect.fn("orders.takeBackAndRefund")(function* ({
  id,
  once,
  amount,
  ...taken
}: InputOf<typeof orders, "take_back_and_refund">) {
  yield* refundToo(id, once, taken, amount);
});

/** All that is in a parcel that is back or lost. */
const allOf = Effect.fnUntraced(function* (id: string, number: number) {
  const from = yield* parcelToReport(id, number);
  const things = from.things
    .flatMap(({ line, quantity, unfit }) => [
      { line, quantity: quantity - unfit, restock: true },
      { line, quantity: unfit, restock: false },
    ])
    .filter(({ quantity }) => quantity > 0);
  return { from, things };
});

export const cancelParcel = Effect.fn("orders.cancelParcel")(function* ({
  id,
  once,
  parcel,
}: InputOf<typeof orders, "cancel_parcel">) {
  yield* takeBackOnly(id, once, yield* allOf(id, parcel));
});

export const cancelParcelAndRefund = Effect.fn("orders.cancelParcelAndRefund")(function* ({
  id,
  once,
  parcel,
  amount,
}: InputOf<typeof orders, "cancel_parcel_and_refund">) {
  yield* refundToo(id, once, yield* allOf(id, parcel), amount);
});
