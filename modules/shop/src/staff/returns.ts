import { sumOf } from "@repo/definition/numbers/server";
import { wireMoney, type WireMoney } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkPerson,
  Database,
  Events,
  type Evidence,
  recorded,
  recordedAfter,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { type orders, type OrderShown, ReturnedThings } from "../contract/orders.ts";
import type { Origin } from "../contract/returns.ts";
import { refuseWhileOut } from "../orders/cash.ts";
import { chargeOnly, coverageLeft, pieceValue, writeCoverage } from "../orders/coverage.ts";
import { issueOrderCredit, soldPart } from "../orders/invoice.ts";
import { countParcels, type ParcelRow, parcelsOfOrder } from "../orders/parcels.ts";
import { describe, followMoney } from "../orders/paying.ts";
import { samePieces, unitsOf } from "../orders/pieces.ts";
import { refundablePieces } from "../orders/refund-sources.ts";
import { deliveredInstead, ifStill } from "../orders/replacements.ts";
import { requestsOf } from "../orders/requests.ts";
import {
  readReturns,
  recoveredParcels,
  returnedPieces,
  type Received,
} from "../orders/returned.ts";
import {
  hereOf,
  isReleased,
  itemsIn,
  type LineRow,
  linesOfOrder,
  type OrderRow,
  poolHere,
  poolOut,
  withBuyer,
  writeHere,
  writeOut,
  writeTaxes,
} from "../orders/rows.ts";
import { cancelOrder } from "../orders/steps.ts";
import { drop, take, add, type Pool } from "../rules/books.ts";
import { missingOf, notHere } from "../stock/allocation.ts";
import { giveBack } from "../stock/change.ts";
import { activeLocation } from "../stock/levels.ts";
import { forStaff } from "../texts/staff/index.ts";
import { prepareCombined, reserveCombined } from "./refunds.ts";
import { orderChanged, placedOrder, refuseWith, saveOnce } from "./refuse.ts";
import { checkUndecided, reportParcel, parcelToReport } from "./report.ts";

type Things = InputOf<typeof orders, "take_back">["things"];
/** What comes back or is left out, and where it was. */
interface Taken {
  readonly parcel?: number;
  readonly request?: string;
  readonly location?: string;
  readonly revision?: number;
  readonly from: InputOf<typeof orders, "take_back">["from"] | ParcelRow;
  readonly things: Things;
}
/** Pieces that the buyer gave back. All others never reached them, so they are cancelled. */
const isReturned = ({ from }: Taken) => from === "buyer";

/** A revised balance can block the next shipment after the buyer received an earlier one. */
export const orderForReturn = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  if (!isReleased(order) && !order.paid_once)
    return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
  return order;
});

/** Only a buyer who paid in advance can get a refund for goods that never reached them. */
export const canRefundUnsent = (order: OrderRow) => order.pay_by === "online";

/** What the buyer paid for some things of an order that are still theirs. */
export const priceThings = Effect.fnUntraced(function* ({
  id,
  from,
  things,
}: InputOf<typeof orders, "price_of">) {
  const order = yield* orderForReturn(id);
  const { currency } = order;
  if (from === "shelf" && !canRefundUnsent(order)) return wireMoney(0, currency);
  const lines = yield* linesOfOrder(id);
  const byId = new Map(lines.map((line) => [line.id, line]));
  const pieces = [];
  const coverage = from === "shelf" ? yield* coverageLeft(id, true) : null;
  const receive =
    from === "buyer" && lines.some((line) => line.exchange_value !== null)
      ? yield* returnedPieces(id, null, false)
      : null;
  for (const [lineId, selected] of Map.groupBy(things, (thing) => thing.line)) {
    const line = byId.get(lineId);
    if (!line) continue;
    const quantity = unitsOf(selected, lineId);
    if (from === "shelf" && !isReleased(order) && quantity > line.stranded)
      return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
    const pool = from === "buyer" ? poolOut(line) : poolHere(line);
    const gone = drop(pool, Math.min(quantity, pool.units)).gone;
    if (receive && gone.units) {
      pieces.push(...(yield* receive(lineId, gone.units)));
    } else
      pieces.push({
        line: lineId,
        coverage: coverage?.(line, gone) ?? chargeOnly(gone.value),
        value: gone.value,
      });
  }
  const minorUnits =
    coverage || receive ? yield* refundablePieces(id, pieces) : sumOf(pieces.map(pieceValue));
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

type Loose<Row> = { readonly [Key in keyof Row]?: Row[Key] | null | undefined };

/** What names a return. A retry has to match all of it. */
const recordOf = ({
  from,
  parcel,
  request,
  location,
  revision,
  things,
}: Loose<Pick<Taken, "parcel" | "request" | "location" | "revision">> & {
  readonly from: typeof Origin.Type | ParcelRow;
  readonly things: Things;
}) => ({
  origin: typeof from === "string" ? from : "carrier",
  parcel: typeof from === "string" ? (parcel ?? null) : from.number,
  request: request ?? null,
  location: location ?? null,
  revision: revision ?? null,
  things,
});

type Saved = Effect.Success<ReturnType<typeof readReturns>>[number];
/** The return itself proves what came back. Whoever chose something else since hears that. */
const provenBy = Effect.fnUntraced(function* (once: string, isSame: (saved: Saved) => boolean) {
  const { sql } = yield* Database;
  return {
    other: forStaff.said("return.doneBefore"),
    find: Effect.map(
      readReturns(sql`SELECT * FROM shop_returns WHERE id = ${once}`),
      ([saved]) => saved && (isSame(saved) ? "same" : "other"),
    ),
  } satisfies Evidence<unknown, unknown>;
});

/** An inspection leaves out the amount, which its refund writes later. */
const returnEvidence = (
  id: string,
  once: string,
  record: ReturnType<typeof recordOf>,
  amount?: number | null,
) =>
  provenBy(
    once,
    (saved) =>
      saved.order_id === id &&
      (amount === undefined || saved.amount === amount) &&
      Equal.equals(recordOf({ ...saved, from: saved.origin }), record),
  );

/**
 * Staff cancel a parcel, and not a list of things. What is known of those can change afterwards, when
 * the courier brings it back or somebody looks into it. Only an inspection has a revision.
 */
const cancelEvidence = (id: string, once: string, parcel: number, amount: number | null) =>
  provenBy(
    once,
    (saved) =>
      saved.order_id === id &&
      saved.origin === "carrier" &&
      saved.parcel === parcel &&
      saved.revision === null &&
      saved.amount === amount,
  );

/** Staff sort the units of a line in order. This counts the good ones between two positions. */
function sellable(things: Things, start: number, end: number) {
  let good = 0;
  let first = 0;
  for (const { quantity, restock } of things) {
    const last = first + quantity;
    if (restock) good += Math.max(0, Math.min(last, end) - Math.max(first, start));
    first = last;
  }
  return good;
}

/** Everything that changes in the shop when things come back or are left out, for one batch. */
const takeIn = Effect.fnUntraced(function* (
  order: OrderRow,
  once: string,
  taken: Taken,
  amount: number | null,
) {
  const { id, status, pay_by: pays } = order;
  const { from, things, request, location } = taken;
  if (location) yield* activeLocation(location);
  const requested = request ? (yield* requestsOf(id)).find((row) => row.id === request) : undefined;
  if (
    request &&
    (from !== "buyer" ||
      requested?.state !== "approved" ||
      requested.parcel !== taken.parcel ||
      things.some(
        ({ line }) =>
          !requested.things.some(
            (item) => item.line === line && unitsOf(things, line) <= item.outstanding,
          ),
      ))
  )
    return yield* orderChanged;
  const record = recordOf(taken);
  const parcel = typeof from === "string" ? null : from;
  const { sql } = yield* Database;
  const refuse = yield* refuseWith;
  const { staff } = yield* Call;
  if (from === "shelf" && !isReleased(order))
    return yield* staffRefusal("condition", forStaff.said("order.unpaid"));
  if (status === "cancelled" && from === "shelf")
    return yield* staffRefusal("condition", forStaff.said("return.stockBack"));
  if (parcel) yield* checkUndecided(parcel);
  const parcels = pays === "cash" ? yield* parcelsOfOrder(id) : [];
  if (isReturned(taken)) yield* refuseWhileOut(parcels);
  const remaining =
    parcel && pays === "cash"
      ? yield* deliveredInstead(order, parcels, parcel, "cancelled")
      : undefined;
  const all = yield* linesOfOrder(id);
  const late =
    isReturned(taken) && recoveredParcels(all, parcels).some((p) => p.number === taken.parcel);
  const lines = new Map(all.map((line) => [line.id, line]));
  const counter = sql(isReturned(taken) ? "returned" : "cancelled");
  const mostOf = (line: LineRow) =>
    parcel ? unitsOf(parcel.things, line.id) : isReturned(taken) ? withBuyer(line) : hereOf(line);
  const shortage = from === "shelf" ? yield* missingOf([id]) : null;
  const statements: Statement<object>[] = [];
  const pieces: (Received & { restocked: number })[] = [];
  const uncollected = pays === "cash" && !isReturned(taken);
  const credits = [];
  const intake =
    from === "shelf"
      ? { shelf: yield* coverageLeft(id) }
      : {
          receive: yield* returnedPieces(id, record.parcel, parcel !== null || late, request),
        };
  for (const [line, some] of Map.groupBy(things, (thing) => thing.line)) {
    const found = lines.get(line);
    const units = unitsOf(some, line);
    if (!found || found.kind !== "item" || (!late && units > mostOf(found)))
      return yield* staffRefusal("condition", forStaff.said("return.tooMany"));
    const pool = isReturned(taken) ? poolOut(found) : poolHere(found);
    let parts: Received[];
    if (intake.receive) parts = yield* intake.receive(line, units);
    else {
      const { gone } = drop(pool, units);
      parts = [{ line, parcel_id: null, coverage: intake.shelf(found, gone), ...gone }];
    }
    const [first, ...rest] = parts;
    if (!first) return yield* staffRefusal("condition", forStaff.said("return.tooMany"));
    let restocked = 0;
    let offset = 0;
    for (const part of parts) {
      const fit = sellable(some, offset, offset + part.units);
      pieces.push({ ...part, restocked: fit });
      restocked += fit;
      offset += part.units;
    }
    // The cancelled parcel has already left both pools. Its own pieces bound a late return.
    const removed = remaining?.get(line) ?? units;
    if (!late && removed > 0) {
      const received = rest.reduce<Pool>(add, first);
      const leaving = removed === units ? received : drop(received, units - removed).left;
      const { gone, left } = take(pool, leaving);
      if (uncollected && gone.value > 0) credits.push(soldPart(found, gone));
      const now = isReturned(taken) ? writeOut(left) : writeHere(left);
      statements.push(
        refuse(
          forStaff.said("order.changed"),
          sql`SELECT 1 FROM shop_order_lines WHERE id = ${line}
            AND (returned <> ${found.returned} OR cancelled <> ${found.cancelled}
              OR sent <> ${found.sent} OR stranded <> ${found.stranded})`,
        ),
        sql<object>`UPDATE shop_order_lines SET ${counter} = ${counter} + ${removed},
          ${sql.update(now)} WHERE id = ${line}`,
      );
    }
    // Cancel unfilled pieces first. They were reserved but cannot have been damaged on the shelf.
    const released = shortage ? Math.min(units, notHere(shortage(found))) : 0;
    statements.push(
      ...(yield* giveBack([{ variant: found.variant, units: Math.max(released, restocked) }], {
        reason: parcel ? "parcel" : from === "shelf" ? "cancelled" : "returned",
        order: id,
        ...(location && { location }),
      })),
    );
  }
  if (
    parcel &&
    taken.revision !== undefined &&
    pays === "online" &&
    itemsIn(all).every((line) => line.cancelled + unitsOf(things, line.id) === line.quantity)
  ) {
    for (const charge of all) {
      if (charge.kind !== "item" && charge.unbilled_value > 0)
        pieces.push({
          line: charge.id,
          parcel_id: parcel.id,
          restocked: 0,
          coverage: chargeOnly(charge.unbilled_value),
          ...poolHere(charge),
        });
    }
  }
  // A courier collects the fees only if another parcel can still leave.
  const waits = itemsIn(all).reduce((sum, line) => sum + hereOf(line) + line.stranded, 0);
  const leaving = remaining
    ? Array.from(remaining.values()).reduce((sum, value) => sum + value, 0)
    : things.reduce((sum, one) => sum + one.quantity, 0);
  const isLast = !isReturned(taken) && waits === leaving;
  if (pays === "cash" && isLast)
    for (const line of all.filter(({ kind, sent }) => kind !== "item" && sent === 0)) {
      const here = poolHere(line);
      if (here.value > 0) credits.push(soldPart(line, here));
      statements.push(
        sql<object>`UPDATE shop_order_lines SET ${sql.update(writeHere(drop(here, here.units).left))},
          cancelled = cancelled + ${here.units} WHERE id = ${line.id}`,
      );
    }
  const at = yield* Clock.currentTimeMillis;
  yield* saveOnce([
    sql<object>`INSERT INTO shop_returns ${sql.insert({
      ...record,
      id: once,
      order_id: id,
      things: writeThings(things),
      amount,
      at,
      by: staff?.name ?? null,
      resolution: uncollected ? "cancelled" : amount === null ? null : "refund",
    })}`,
    ...pieces.map(
      ({ taxes, coverage, ...piece }) =>
        sql<object>`INSERT INTO shop_return_pieces ${sql.insert({
          ...piece,
          inspection: once,
          coverage: writeCoverage(coverage),
          taxes: writeTaxes(taxes),
        })}`,
    ),
    ...(parcel && !remaining
      ? [
          yield* ifStill(parcel),
          sql<object>`UPDATE shop_parcels SET decided = 'cancelled' WHERE id = ${parcel.id}`,
        ]
      : []),
    ...(requested &&
    requested.things.every((item) => item.outstanding === unitsOf(things, item.line))
      ? [sql<object>`UPDATE shop_return_requests SET state='received' WHERE id=${requested.id}`]
      : []),
    ...statements,
    ...countParcels(sql, id),
    ...(yield* (yield* Events).save("order.returned", {
      orderId: id,
      from: typeof from === "string" ? from : "parcel",
      parcel: record.parcel,
      things,
    })),
    ...(taken.revision !== undefined
      ? []
      : [
          refuse(
            forStaff.said("return.all"),
            sql`SELECT 1 FROM shop_orders o WHERE o.id = ${id} AND o.status = 'placed'
        AND NOT EXISTS (SELECT 1 FROM shop_order_lines l WHERE l.order_id = o.id
          AND l.kind = 'item' AND l.cancelled < l.quantity)`,
          ),
        ]),
  ]);
  if (uncollected) yield* issueOrderCredit(order, `shop:${id}:uncollected:${once}`, at, credits);
});

const takeBackOnly = Effect.fnUntraced(function* (id: string, once: string, taken: Taken) {
  yield* recorded({
    evidence: yield* returnEvidence(id, once, recordOf(taken), null),
    repeat: Effect.void,
    perform: Effect.gen(function* () {
      yield* takeIn(yield* orderForReturn(id), once, taken, null);
      if (taken.revision !== undefined && typeof taken.from !== "string") {
        const current = yield* describe(id);
        if (current && itemsIn(current.lines).every((line) => line.cancelled === line.quantity))
          return yield* cancelOrder(current, current.order.paid_once, "carrier");
      }
      // It costs less now, so what has come at the door can be all of it.
      yield* followMoney({ order: id });
    }),
  });
});

interface Refunding<E, R, E2, R2> {
  readonly isReturned: boolean;
  readonly evidence: Evidence<E, R>;
  readonly taken: Effect.Effect<Taken, E2, R2>;
}
const refundToo = Effect.fnUntraced(function* <E, R, E2, R2>(
  id: string,
  once: string,
  { $money: [minorUnits, currency] }: WireMoney,
  { isReturned, evidence, taken }: Refunding<E, R, E2, R2>,
) {
  const order = yield* orderForReturn(id);
  if (!isReturned && !canRefundUnsent(order))
    return yield* staffRefusal("condition", forStaff.said("return.unpaid"));
  if (minorUnits <= 0 || currency !== order.currency || order.payment_id === null)
    return yield* staffRefusal(
      "invalid",
      forStaff.said("return.amount", { currency: order.currency }),
    );
  yield* recordedAfter({
    evidence,
    repeat: Effect.void,
    prepare: Effect.all([taken, prepareCombined(id)]),
    perform: Effect.fnUntraced(function* ([things, checks]) {
      const current = yield* orderForReturn(id);
      if (current.revision !== order.revision) return yield* orderChanged;
      yield* takeIn(current, once, things, minorUnits);
      yield* reserveCombined(current, once, minorUnits, checks);
    }),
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
  yield* refundToo(id, once, amount, {
    isReturned: isReturned(taken),
    evidence: yield* returnEvidence(id, once, recordOf(taken), amount.$money[0]),
    taken: Effect.succeed(taken),
  });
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
  yield* recorded({
    evidence: yield* cancelEvidence(id, once, parcel, null),
    repeat: Effect.void,
    perform: Effect.flatMap(allOf(id, parcel), (taken) => takeBackOnly(id, once, taken)),
  });
});

export const cancelParcelAndRefund = Effect.fn("orders.cancelParcelAndRefund")(function* ({
  id,
  once,
  parcel,
  amount,
}: InputOf<typeof orders, "cancel_parcel_and_refund">) {
  yield* refundToo(id, once, amount, {
    isReturned: false,
    evidence: yield* cancelEvidence(id, once, parcel, amount.$money[0]),
    taken: allOf(id, parcel),
  });
});

const inspect = Effect.fnUntraced(function* (
  id: string,
  once: string,
  asked: Omit<InputOf<typeof orders, "inspect_return">, "id" | "once">,
) {
  const { revision, from, parcel, things, request, location } = asked;
  const order = yield* orderForReturn(id);
  if (revision !== order.revision) return yield* orderChanged;
  if (from === "carrier") {
    if (request || location) return yield* staffRefusal("invalid", forStaff.said("order.changed"));
    const original = yield* parcelToReport(id, parcel);
    if (
      original.state !== "back" ||
      original.decided !== null ||
      !samePieces(original.things, things)
    )
      return yield* orderChanged;
    const unfit = things
      .filter((one) => !one.restock)
      .map(({ line, quantity }) => ({ line, quantity }));
    if (original.looked_at === null) yield* reportParcel({ id, parcel, state: "back", unfit });
    else if (original.things.some((one) => one.unfit !== unitsOf(unfit, one.line)))
      return yield* orderChanged;
  }
  const origin = from === "carrier" ? yield* parcelToReport(id, parcel) : from;
  yield* takeBackOnly(id, once, { ...asked, from: origin });
});

export const inspectReturn = Effect.fn("orders.inspectReturn")(function* ({
  id,
  once,
  ...asked
}: InputOf<typeof orders, "inspect_return">) {
  yield* checkPerson("orders.edit");
  yield* recorded({
    evidence: yield* returnEvidence(id, once, recordOf(asked)),
    repeat: Effect.void,
    perform: inspect(id, once, asked),
  });
  return { id: once };
});
