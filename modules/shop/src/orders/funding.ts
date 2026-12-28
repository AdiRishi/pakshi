import { wireMoney } from "@repo/definition/wire";
import { ask, checkPerson, Database, readerFor, Refusal } from "@repo/module/runtime";
import { checkOrderAmount, closeUnpaid, isSettled } from "@repo/payments";
import { orderMoney, type OrderPayment } from "@repo/payments/contract";
import * as Effect from "effect/Effect";

import type { OrderShown } from "../contract/orders.ts";
import { confirmedRefund, holdsOrder, paymentPurpose } from "../rules/settlement.ts";
import { placedOrder } from "../staff/refuse.ts";
import { forVisitors } from "../texts/index.ts";
import { allocationsOf, allocatePayments } from "./allocations.ts";
import { dueAtDoor } from "./cash.ts";
import { parcelsOf } from "./parcels.ts";
import { type LineRow, costOf, linesOf, type OrderRow } from "./rows.ts";
import { payOrder } from "./steps.ts";

const unresolved = new Refusal({
  code: "condition",
  message: "Wait for the bank to confirm payment before changing the order.",
});

export const paymentFor = Effect.fnUntraced(function* (order: OrderRow, amount: number) {
  const { language, currency, number, name, email } = order;
  const say = forVisitors.in(yield* readerFor(language));
  return {
    order: order.id,
    once: null,
    title: number === null ? say("yourOrder") : say("order", { number: String(number) }),
    amount,
    currency,
    language,
    buyer: { accountId: order.account_id, guest: order.guest, name, email },
    returnTo: order.return_to,
    cameFrom: order.came_from,
  };
});

/** First payment against the saved lines of a draft, inside its submission transaction. */
export const openFunding = Effect.fnUntraced(function* (
  order: OrderRow,
  deposit: number | null,
  quoteChanged = false,
) {
  const { sql } = yield* Database;
  const { total } = costOf((yield* linesOf([order.id])).get(order.id) ?? []);
  const amount = deposit ?? total;
  if (deposit !== null) {
    if (deposit <= 0 || deposit >= total)
      return yield* new Refusal({
        code: "invalid",
        message: "A deposit must leave a balance to pay.",
      });
    yield* checkOrderAmount(order.currency, total - deposit);
  }
  yield* checkOrderAmount(order.currency, amount);
  yield* sql`UPDATE shop_orders SET deposit=${deposit} WHERE id=${order.id}`;
  const payment = yield* paymentFor(order, amount);
  return { ...(yield* ask(orderMoney, "start", { ...payment, quoteChanged })), amount };
});

export function funding(order: OrderRow, total: number, payments: readonly OrderPayment[]) {
  const real = payments.filter((payment) => !payment.isMistaken);
  const receipts = real.filter((payment) => payment.state === "paid");
  const paid = receipts.reduce((sum, p) => sum + p.amount, 0);
  const refunded = receipts.reduce((sum, p) => sum + p.refunded, 0);
  const disputed = receipts.reduce((sum, p) => sum + p.disputed, 0);
  const goingBack = receipts.reduce((sum, p) => sum + p.goingBack, 0);
  const returned = receipts.reduce((sum, p) => sum + confirmedRefund(p), 0);
  const held = holdsOrder(order, disputed);
  const checking = real
    .filter((p) => p.state === "processing" || (p.state === "open" && !p.url))
    .reduce((sum, p) => sum + p.amount, 0);
  const open = real.find((p) => p.state === "open");
  const net = paid - refunded;
  const due =
    order.status === "cancelled" || order.paid_at !== null ? 0 : Math.max(0, total - paid);
  const credit = Math.max(0, net - total);
  const url = held || checking || !due ? null : (open?.url ?? null);
  return {
    paid,
    refunded,
    returned,
    goingBack,
    retained: net + goingBack,
    disputed,
    held,
    checking,
    due,
    credit,
    url,
    toPay: url && open ? { amount: open.amount, url } : null,
    declined: url !== null && !!open?.declined,
  };
}

export const fundingOf = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  const { total } = costOf((yield* linesOf([id])).get(id) ?? []);
  return funding(order, total, yield* ask(orderMoney, "of", { order: id }));
});

export const openBalance = Effect.fnUntraced(function* (
  order: OrderRow,
  amount: number,
  once: string,
) {
  return yield* ask(orderMoney, "balance", { ...(yield* paymentFor(order, amount)), once });
});

export const prepareRevisionFunding = Effect.fnUntraced(function* (id: string) {
  const payments = yield* ask(orderMoney, "of", { order: id });
  for (const payment of payments) {
    if (
      payment.state === "processing" ||
      (payment.state === "open" && !(yield* isSettled(payment.id)))
    )
      return yield* unresolved;
  }
});

export const reviseFunding = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  if (order.pay_by === "cash") return;
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const { total } = costOf(lines);
  const payments = yield* ask(orderMoney, "of", { order: id });
  const { paid, held, checking } = funding(order, total, payments);
  if (held || checking) return yield* unresolved;
  yield* allocatePayments(order, lines, payments);
  const due = total - paid;
  for (const payment of payments) if (payment.state === "open") yield* closeUnpaid(payment.id);
  if (due > 0) {
    yield* checkOrderAmount(order.currency, due);
    yield* openBalance(order, due, `revision:${order.revision}`);
    return;
  }
  // Closing a balance notifies the shop and can settle the revised order in this transaction.
  const current = yield* placedOrder(id);
  if (current.paid_at !== null) return;
  const parcels = (yield* parcelsOf([id])).get(id) ?? [];
  yield* payOrder({ order: current, lines, parcels }, current.updated_at);
});

export const showFunding = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  cashDue: number | null,
) {
  const payments = yield* ask(orderMoney, "of", { order: order.id });
  const result = funding(order, costOf(lines).total, payments);
  const allocations = yield* allocationsOf(order.id);
  const money = (amount: number) => wireMoney(amount, order.currency);
  return {
    deposit: order.deposit === null ? null : money(order.deposit),
    paid: money(result.paid),
    held: result.held,
    disputed: money(result.disputed),
    retained: money(result.retained),
    due: money(cashDue ?? result.due),
    credit: money(result.credit),
    checking: money(result.checking),
    declined: result.declined,
    payments: payments.map((p) => ({
      id: p.id,
      attempt: p.attempt,
      purpose: paymentPurpose(order, p),
      disputed: money(p.disputed),
      state: p.isMistaken
        ? "mistaken"
        : p.state === "processing" || (p.state === "open" && !p.url)
          ? "checking"
          : p.state,
      way: p.way,
      paidAt: p.paidAt,
      amount: money(p.amount),
      refunded: money(p.refunded),
      goingBack: money(p.goingBack),
      allocations: (allocations.get(p.id) ?? []).map(({ line, amount }) => ({
        line,
        amount: money(amount),
      })),
    })),
  } satisfies NonNullable<OrderShown["funding"]>;
});

export const orderFunding = Effect.fn("orders.funding")(function* ({
  id,
}: {
  readonly id: string;
}) {
  yield* checkPerson("payments.read");
  const order = yield* placedOrder(id);
  const lines = (yield* linesOf([id])).get(id) ?? [];
  const parcels = (yield* parcelsOf([id])).get(id) ?? [];
  return yield* showFunding(order, lines, dueAtDoor(order, lines, parcels));
});
