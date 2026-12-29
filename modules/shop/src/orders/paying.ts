import { describeThing, moneyText } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { ask, Database, readerFor, Refusal } from "@repo/module/runtime";
import { type OrderPayment, orderMoney } from "@repo/payments/contract";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { orderUrl } from "../order-page/url.ts";
import { cashSettlement, onlineSettlement, receiptsOf } from "../rules/settlement.ts";
import { missingOf } from "../stock/allocation.ts";
import { forVisitors } from "../texts/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { allocatePayments } from "./allocations.ts";
import { carryOut } from "./carry-out.ts";
import { cashToCollect, collectingLate, dueAtDoor } from "./cash.ts";
import { placeOf, whereItGoes, whereToCollect } from "./emails.ts";
import { funding, openBalance } from "./funding.ts";
import { endHolds, holdLonger } from "./holds.ts";
import { creditOrderBalance, issuingOrderCredit } from "./invoice.ts";
import { parcelsOf } from "./parcels.ts";
import { costOf, itemsIn, linesOf, orderById } from "./rows.ts";
import { awaitMoney, cancelOrder, type Described, payOrder, placeOrder } from "./steps.ts";
import { stockNotices } from "./stock-notice.ts";

type Hooks = NonNullable<(typeof orderMoney)["hooks"]>;
type Told<Name extends keyof Hooks> = Hooks[Name]["input"]["Type"];

/** An order with everything that a step needs. */
export const describe = Effect.fnUntraced(function* (id: string) {
  const order = yield* orderById(id);
  // Nobody paid it for a month, so it was deleted.
  if (!order) return null;
  return {
    order,
    lines: (yield* linesOf([id])).get(id) ?? [],
    parcels: (yield* parcelsOf([id])).get(id) ?? [],
  } satisfies Described;
});

const cancelledAlready = new Refusal({
  code: "not_found",
  message: "This order is cancelled.",
  says: forStaff.said("order.isCancelled"),
});

/**
 * The order follows its money, inside the transaction that changes it. It is placed once money is there
 * or on its way, also if that comes late, and paid once the money covers all of it.
 */
export const followMoney = Effect.fn("orders.followMoney")(function* ({
  order: id,
  refund,
}: Told<"changed">) {
  const { sql } = yield* Database;
  const found = yield* describe(id);
  if (!found) return;
  const payments = yield* ask(orderMoney, "of", { order: id });
  if (refund && !(yield* issuingOrderCredit)) {
    if (
      found.parcels.some((parcel) => parcel.late_cash && parcel.cash_payment === refund.payment)
    ) {
      yield* creditOrderBalance(found.order, yield* Clock.currentTimeMillis, {
        kind: "late",
        ...refund,
      });
    } else if (found.order.status === "cancelled") {
      yield* creditOrderBalance(found.order, yield* Clock.currentTimeMillis, {
        kind: "cancelled",
        request: refund.request,
        payments,
      });
    }
  }
  if (found.order.pay_by === "cash" && found.order.status !== "draft")
    return yield* followCash(found, payments);
  if (found.order.status === "cancelled") {
    // Refund reservations can leave part of a receipt here. No new payment can arrive.
    if (!refund && (payments.some((p) => p.state === "open") || receiptsOf(payments).length))
      return yield* cancelledAlready;
    return;
  }
  const { total } = costOf(found.lines);
  const bill = onlineSettlement(payments, total);
  if (bill.current && bill.current.id !== found.order.payment_id)
    yield* sql`UPDATE shop_orders SET payment_id = ${bill.current.id} WHERE id = ${id}`;
  if (found.order.status === "draft") {
    if (!bill.place) {
      const statements =
        bill.holdUntil === null
          ? yield* endHolds(id)
          : yield* holdLonger(found.order, bill.holdUntil);
      return yield* carryOut(statements);
    }
    yield* placeOrder(found);
  }
  const current = (yield* describe(id)) ?? found;
  yield* allocatePayments(current.order, current.lines, payments);
  const { deposit } = current.order;
  if (
    deposit !== null &&
    !current.order.paid_once &&
    payments.every((p) => p.once === null) &&
    payments.some(
      (p) =>
        p.state === "paid" &&
        !p.isMistaken &&
        !p.isCancelled &&
        p.refunded === 0 &&
        p.amount === deposit,
    )
  ) {
    yield* openBalance(current.order, total - deposit, "balance");
    return;
  }
  const step = bill.next(current.order);
  switch (step.kind) {
    case "hold":
      yield* sql`UPDATE shop_orders SET released_at = NULL WHERE id=${id}`;
      return;
    case "pay":
      return yield* payOrder(current, step.at ?? (yield* Clock.currentTimeMillis));
    case "wait":
      return yield* awaitMoney(current.order, step.until);
    case "cancel":
      return yield* cancelOrder(current, step.wasPaid, payments);
    case "unchanged":
      return;
  }
});

const saidAtParcel = new Refusal({
  code: "condition",
  message: "The courier brought this money for a parcel. Report what really became of the parcel.",
  says: forStaff.said("cash.atParcel"),
});

/**
 * An order that is paid at the door is there before its money, so it doesn't end without it. It counts as
 * paid once the couriers have brought what everything in it costs now.
 */
const followCash = Effect.fnUntraced(function* (
  found: Described,
  payments: readonly OrderPayment[],
) {
  const { sql } = yield* Database;
  const { order, lines } = found;
  const wrong = payments.filter(({ isMistaken }) => isMistaken).map(({ id }) => id);
  if (found.parcels.some(({ cash_payment: id }) => id !== null && wrong.includes(id)))
    return yield* saidAtParcel;
  const event = yield* collectingLate;
  const late = new Set(
    found.parcels
      .filter((parcel) => parcel.late_cash && parcel.decided !== null)
      .map((parcel) => parcel.cash_payment),
  );
  const { latest, covered } = cashSettlement(
    payments,
    lines,
    order.cash_unit,
    cashToCollect(order, lines, found.parcels),
    (payment) => late.has(payment.id) || (event !== null && payment.once === event),
  );
  yield* sql`UPDATE shop_orders SET payment_id = ${latest?.id ?? null} WHERE id = ${order.id}`;
  // A courier can still bring money after staff cancelled the order.
  if (order.status !== "placed") return;
  if (payments.some(({ isCancelled }) => isCancelled)) {
    yield* cancelOrder(found, true, payments);
    return;
  }
  if (Boolean(covered) === (order.paid_at !== null)) return;
  if (covered) yield* payOrder(found, covered.paidAt ?? (yield* Clock.currentTimeMillis));
  else yield* sql`UPDATE shop_orders SET paid_at = NULL WHERE id = ${order.id}`;
});

export const reservation = Effect.fnUntraced(function* ({
  order: id,
  payment,
}: Told<"reservation">) {
  const order = yield* orderById(id);
  if (
    !order?.staff_draft ||
    order.status !== "draft" ||
    order.draft_confirmation === null ||
    order.payment_id !== payment
  )
    return null;
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const expected = itemsIn(lines).flatMap(({ quoted_waiting: quantity, quoted_comes_on: day }) =>
    day && quantity > 0 ? [{ day, quantity }] : [],
  );
  return { expected };
});

export const instalments = Effect.fnUntraced(function* ({
  order: id,
  payment,
}: Told<"instalments">) {
  const order = yield* orderById(id);
  if (!order || order.status === "cancelled") return null;
  const payments = yield* ask(orderMoney, "of", { order: id });
  const link = payments.find(({ id }) => id === payment);
  if (!link || link.isCancelled || link.isMistaken || link.state === "closed") return null;
  const { total } = costOf((yield* linesOf([id])).get(id) ?? []);
  const { paid, due, checking } = funding(order, total, payments);
  return { total, deposit: order.deposit, paid, due, checking, declined: link.declined };
});

/** Whether the clock ends an order after the last day to pay it. */
export const endsUnpaid = Effect.fnUntraced(function* ({ order: id }: Told<"ends">) {
  const order = yield* orderById(id);
  return order !== null && order.pay_until !== null && order.fulfilment_state === "unsent";
});

/** What was in the order, and where it goes or where the buyer collects it. */
export const describeOnReceipt = Effect.fnUntraced(function* ({
  order: id,
  language,
  kind,
  recipient,
}: Told<"receipt">) {
  const found = yield* describe(id);
  if (
    !found ||
    found.order.placed_at === null ||
    found.order.email?.toLowerCase() !== recipient.toLowerCase()
  )
    return [];
  const { order, lines, parcels } = found;
  const reader = yield* readerFor(language);
  const say = forVisitors.in(reader);
  const page: EmailPart = {
    link: { label: say("page.see"), url: (yield* orderUrl(order)).href },
  };
  if (kind === "refund") return [page];
  if (order.status === "cancelled") return [];
  const money = (minorUnits: number) => moneyText(minorUnits, order.currency, reader.locale);
  const { code } = order;
  const { delivery, fee, total, taxes } = costOf(lines);
  const due = dueAtDoor(order, lines, parcels);
  const split =
    order.deposit === null
      ? null
      : funding(order, total, yield* ask(orderMoney, "of", { order: id }));
  const percent = new Intl.NumberFormat(reader.locale, {
    style: "percent",
    maximumFractionDigits: 4,
  });
  const included = taxes
    .filter(({ amount }) => amount > 0)
    .map(({ name, ppm, amount }) =>
      say("mail.tax", {
        name,
        percent: percent.format(ppm / 1_000_000),
        amount: { minorUnits: amount, currency: order.currency },
      }),
    );
  const missing = yield* missingOf([id]);
  const notices = itemsIn(lines).flatMap((line) =>
    stockNotices({ ...line, ...missing(line) }, say),
  );
  const things = itemsIn(lines).map((line) => {
    const thing = describeThing(line);
    return [code === null ? thing : say("withCode", { thing, code }), money(line.value)] as const;
  });
  const table: EmailPart = {
    table: [
      ...things,
      [delivery.title, money(delivery.price)] as const,
      ...(fee ? [[fee.title, money(fee.price)] as const] : []),
      // A receipt can be for the cash of one parcel, so the amount above isn't what all of this costs.
      ...(due === null && !split ? [] : [[say("total"), money(total)] as const]),
      ...(split
        ? [
            [say("page.paid"), money(split.paid)] as const,
            [say("balance"), money(split.due)] as const,
          ]
        : []),
      ...(due ? [[say("mail.toPay"), money(due)] as const] : []),
    ],
  };
  const where = order.collects
    ? whereToCollect(placeOf(order, delivery.title), reader)
    : whereItGoes(order.address, order.name ?? "", reader);
  const tax: readonly EmailPart[] = included.length
    ? [{ small: say("mail.taxes", { taxes: { all: included } }) }]
    : [];
  return [table, ...notices.map((text) => ({ text })), ...tax, page, ...where];
});
