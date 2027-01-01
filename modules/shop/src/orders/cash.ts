import { type Exact, exact } from "@repo/definition/numbers/server";
import { ask, Call, Database, readerFor, staffReader, staffRefusal } from "@repo/module/runtime";
import { orderMoney } from "@repo/payments/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { drop } from "../rules/books.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allocatePayments } from "./allocations.ts";
import { creditOrderBalance, invoiceLateCash } from "./invoice.ts";
import { isOut, type ParcelRow } from "./parcels.ts";
import { linesOfOrder, hereOf, type LineRow, type OrderRow, poolHere } from "./rows.ts";

/*
 * Cash that a buyer pays at the door. A parcel is to bring what is in it, with the delivery and the fee in
 * the first one. The books hear of it once the courier has it.
 */

/** Pieces of lines, by the ID of the line. */
type Units = (line: LineRow) => number;

/** A parcel that is with the courier, who will ask for money that nobody has yet. */
export const bringsCash = (parcel: ParcelRow) =>
  parcel.collect !== null &&
  parcel.cash_payment === null &&
  (parcel.state === "sent" || parcel.state === "refused");

/** What parcels were worth, without what their couriers were to collect. */
const leftBy = (parcels: readonly ParcelRow[]) =>
  exact(0).plus(
    ...parcels.filter(isOut).map(({ value, collect }) => exact(value).minus(collect ?? 0)),
  );

const inWholeUnits = ({ cash_unit: unit }: Pick<OrderRow, "cash_unit">, amount: Exact) =>
  amount.ratio(1, unit, amount.compare(0) < 0 ? "up" : "down").times(unit);

/**
 * What the courier asks for a parcel with these pieces, or `null` if the buyer has paid. What isn't a
 * whole unit is left for the next parcel, and the order as a whole always is one.
 */
export function cashFor(
  order: OrderRow,
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
  units: Units,
) {
  if (order.pay_by !== "cash") return null;
  const here = lines.map((line) => drop(poolHere(line), units(line)).gone.value);
  return inWholeUnits(order, exact(0).plus(...here, leftBy(parcels))).units;
}

/** What goes with the next parcel beside its pieces: the delivery and the fee, unless one has them. */
export const ridesAlong = (line: LineRow) => line.kind !== "item" && hereOf(line) > 0;

/** What the buyer still has to pay at the door, or `null` if they pay online. */
export function dueAtDoor(
  order: OrderRow,
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
) {
  if (order.pay_by !== "cash" || order.status === "cancelled") return null;
  return order.paid_at === null ? cashToCollect(order, lines, parcels) : 0;
}

/** A receipt on goods that came back cannot pay for another parcel. */
export function cashToCollect(
  order: OrderRow,
  lines: readonly LineRow[],
  parcels: readonly ParcelRow[],
) {
  const here = lines.map(({ unbilled_value }) => unbilled_value);
  const waiting = parcels.filter(bringsCash).map(({ collect }) => collect ?? 0);
  return inWholeUnits(order, exact(0).plus(...here, leftBy(parcels))).plus(...waiting).units;
}

/** Payments notifies the order before the parcel can store the new receipt ID. */
export const collectingLate = Context.Reference<string | null>("@repo/shop/collectingLate", {
  defaultValue: () => null,
});

/** The courier has the money of a parcel. */
export const takeCash = Effect.fnUntraced(function* (
  order: OrderRow,
  parcel: ParcelRow,
  at: number,
  event: string,
  recovery: "mixed" | "cancelled" | null = null,
) {
  if (!parcel.collect || parcel.cash_payment !== null) return;
  const { sql } = yield* Database;
  const say = forVisitors.in(yield* readerFor(order.language));
  const lines = yield* linesOfOrder(order.id);
  const late = recovery !== null || parcel.decided === "cancelled" || order.status === "cancelled";
  const { id } = yield* ask(orderMoney, "cash", {
    order: order.id,
    once: event,
    title: say("order", { number: String(order.reference) }),
    amount: parcel.collect,
    currency: order.currency,
    buyer: {
      accountId: order.account_id,
      guest: order.guest,
      name: order.name,
      email: order.email,
    },
    language: order.language,
    returnTo: order.return_to,
    cameFrom: order.came_from,
    at,
  }).pipe(Effect.provideService(collectingLate, late && recovery !== "mixed" ? event : null));
  yield* sql`UPDATE shop_parcels SET cash_payment = ${id}, late_cash = ${Number(late)} WHERE id = ${parcel.id}`;
  if (late) yield* invoiceLateCash(order, lines, parcel, id, at);
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  yield* allocatePayments(order, lines, payments, { id: parcel.id, payment: id });
});

/** The report was wrong, so the courier doesn't have it. */
export const cashNeverCame = Effect.fnUntraced(function* (
  order: OrderRow,
  parcel: ParcelRow,
  at: number,
) {
  if (parcel.cash_payment === null) return;
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const say = forStaff.in(yield* staffReader);
  yield* sql`UPDATE shop_parcels SET cash_payment = NULL, late_cash = 0 WHERE id = ${parcel.id}`;
  yield* ask(orderMoney, "no_cash", {
    payment: parcel.cash_payment,
    by: staff?.name ?? say("cash.courier"),
    reason: say("cash.corrected"),
  });
  if (parcel.late_cash)
    yield* creditOrderBalance(order, at, { kind: "reversed", payment: parcel.cash_payment });
});

/** The courier will ask for the money at the door, whatever staff decide here. */
export const refuseWhileOut = Effect.fnUntraced(function* (parcels: readonly ParcelRow[]) {
  const out = parcels.find(bringsCash);
  if (out)
    return yield* staffRefusal(
      "condition",
      forStaff.said("cash.isOut", { number: String(out.number) }),
    );
});
