import { exact, moneyOf, sumOfMoney } from "@repo/definition/numbers/server";
import { wireMoney } from "@repo/definition/wire";
import { ask, checkPerson, Database, readerFor, Refusal } from "@repo/module/runtime";
import {
  checkOrderAmount,
  closeUnpaid,
  confirmedRefund,
  isSettled,
  retainedAmount,
} from "@repo/payments";
import { orderMoney, type OrderPayment } from "@repo/payments/contract";
import * as Effect from "effect/Effect";

import type { OrderShown } from "../contract/orders.ts";
import { holdsOrder, paymentPurpose } from "../rules/settlement.ts";
import { placedOrder } from "../staff/refuse.ts";
import { forVisitors } from "../texts/index.ts";
import {
  allocationsFor,
  allocatePayments,
  creditOn,
  outstandingCredit,
  type Allocations,
} from "./allocations.ts";
import { dueAtDoor } from "./cash.ts";
import { parcelsOfOrder } from "./parcels.ts";
import { type LineRow, costOf, linesOfOrder, type OrderRow } from "./rows.ts";
import { payOrder } from "./steps.ts";

const unresolved = new Refusal({
  code: "condition",
  message: "Wait for the bank to confirm payment before changing the order.",
});

export const paymentFor = Effect.fnUntraced(function* (order: OrderRow, amount: number) {
  const { language, currency, reference, name, email } = order;
  const say = forVisitors.in(yield* readerFor(language));
  return {
    order: order.id,
    once: null,
    title: reference === null ? say("yourOrder") : say("order", { number: reference }),
    amount,
    currency,
    language,
    buyer: { accountId: order.account_id, guest: order.guest, name, email },
    returnTo: order.return_to,
    cameFrom: order.came_from,
  };
});

export const checkDeposit = Effect.fnUntraced(function* (
  currency: string,
  total: number,
  deposit: number,
) {
  if (deposit <= 0 || deposit >= total)
    return yield* new Refusal({
      code: "invalid",
      message: "A deposit must leave a balance to pay.",
    });
  yield* checkOrderAmount(currency, exact(total).minus(deposit).units);
  yield* checkOrderAmount(currency, deposit);
});

/** First payment against the saved lines of a draft, inside its submission transaction. */
export const openFunding = Effect.fnUntraced(function* (
  order: OrderRow,
  deposit: number | null,
  quoteChanged = false,
) {
  const { sql } = yield* Database;
  const { total } = costOf(yield* linesOfOrder(order.id));
  const amount = deposit ?? total;
  if (deposit === null) yield* checkOrderAmount(order.currency, amount);
  else yield* checkDeposit(order.currency, total, deposit);
  yield* sql`UPDATE shop_orders SET deposit=${deposit} WHERE id=${order.id}`;
  const payment = yield* paymentFor(order, amount);
  return { ...(yield* ask(orderMoney, "start", { ...payment, quoteChanged })), amount };
});

const paymentState = ({ state, url, isMistaken }: OrderPayment) => {
  if (isMistaken) return "mistaken";
  if (state === "processing" || (state === "open" && !url)) return "checking";
  return state;
};

export function funding(order: OrderRow, total: number, payments: readonly OrderPayment[]) {
  const real = payments.filter((payment) => !payment.isMistaken);
  const receipts = real.filter((payment) => payment.state === "paid");
  const inAll = (some: readonly OrderPayment[], of: (payment: OrderPayment) => number) =>
    sumOfMoney(
      order.currency,
      some.map((payment) => moneyOf(of(payment), payment.currency)),
    ).units;
  const paid = inAll(receipts, (p) => p.amount);
  const refunded = inAll(receipts, (p) => p.refunded);
  const disputed = inAll(receipts, (p) => p.disputed);
  const goingBack = inAll(receipts, (p) => p.goingBack);
  const returned = inAll(receipts, confirmedRefund);
  const held = holdsOrder(order, disputed);
  const pending = real.filter((payment) => paymentState(payment) === "checking");
  const checking = inAll(pending, (p) => p.amount);
  const open = real.find((p) => p.state === "open");
  // A correction after dispatch keeps the original payment date but can leave a new bill.
  const settled = order.paid_at !== null && !open && !checking;
  const due =
    order.status === "cancelled" || settled ? 0 : Math.max(0, exact(total).minus(paid).units);
  const url = held || checking || !due ? null : (open?.url ?? null);
  return {
    receipts,
    toCheck: !held && order.status === "placed" && order.pay_by === "online" ? pending : [],
    paid,
    refunded,
    returned,
    goingBack,
    retained: retainedAmount(paid, refunded, goingBack),
    disputed,
    held,
    checking,
    due,
    url,
    toPay: url && open ? { amount: open.amount, url } : null,
    declined: url !== null && !!open?.declined,
  };
}

export const fundingOf = Effect.fnUntraced(function* (id: string) {
  const order = yield* placedOrder(id);
  const { total } = costOf(yield* linesOfOrder(id));
  const payments = yield* ask(orderMoney, "of", { order: id });
  return {
    ...funding(order, total, payments),
    credit: outstandingCredit(payments, yield* allocationsFor([id])),
  };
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

export const reviseFunding = Effect.fnUntraced(function* (id: string, difference: number) {
  const order = yield* placedOrder(id);
  if (order.pay_by === "cash") return;
  const lines = yield* linesOfOrder(id);
  const { total } = costOf(lines);
  const payments = yield* ask(orderMoney, "of", { order: id });
  const { paid, held, checking } = funding(order, total, payments);
  if (held || checking) return yield* unresolved;
  yield* allocatePayments(order, lines, payments);
  if (!difference) return;
  const due = exact(total).minus(paid).units;
  // Closing the only unpaid bill cancels the order. Its successor must already exist.
  if (due > 0) {
    yield* checkOrderAmount(order.currency, due);
    yield* openBalance(order, due, `revision:${order.revision}`);
  } else if (paid === 0 && !order.paid_once) {
    yield* openFunding(order, null);
  }
  for (const payment of payments) if (payment.state === "open") yield* closeUnpaid(payment.id);
  if (due > 0) return;
  // Closing a balance notifies the shop and can settle the revised order in this transaction.
  const current = yield* placedOrder(id);
  if (current.paid_at !== null) return;
  const parcels = yield* parcelsOfOrder(id);
  yield* payOrder(
    { order: current, lines, parcels },
    { paidAt: current.updated_at, amount: total },
  );
});

export function summarizeFunding(
  order: OrderRow,
  lines: readonly LineRow[],
  cashDue: number | null,
  payments: readonly OrderPayment[],
  allocations: Allocations,
) {
  const result = funding(order, costOf(lines).total, payments);
  const money = (amount: number) => wireMoney(amount, order.currency);
  return {
    deposit: order.deposit === null ? null : money(order.deposit),
    paid: money(result.paid),
    held: result.held,
    isTest: payments.some((p) => p.isTest && !p.isMistaken),
    disputed: money(result.disputed),
    retained: money(result.retained),
    due: money(cashDue ?? result.due),
    credit: money(outstandingCredit(payments, allocations)),
    checking: money(result.checking),
    declined: result.declined,
    refunded: money(result.returned),
    goingBack: money(result.goingBack),
  };
}

export const showFunding = Effect.fnUntraced(function* (
  order: OrderRow,
  lines: readonly LineRow[],
  cashDue: number | null,
  payments: readonly OrderPayment[],
) {
  const allocations = yield* allocationsFor([order.id]);
  const money = (amount: number) => wireMoney(amount, order.currency);
  return {
    ...summarizeFunding(order, lines, cashDue, payments, allocations),
    payments: payments.map((p) => ({
      credit: money(creditOn(p, allocations)),
      confirmed: money(p.state === "paid" && !p.isMistaken ? confirmedRefund(p) : 0),
      retained: money(
        p.state === "paid" && !p.isMistaken ? retainedAmount(p.amount, p.refunded, p.goingBack) : 0,
      ),
      id: p.id,
      attempt: p.attempt,
      purpose: paymentPurpose(order, p),
      disputed: money(p.disputed),
      state: paymentState(p),
      way: p.way,
      paidAt: p.paidAt,
      isTest: p.isTest,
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
  const lines = yield* linesOfOrder(id);
  const parcels = yield* parcelsOfOrder(id);
  const payments = yield* ask(orderMoney, "of", { order: id });
  return yield* showFunding(order, lines, dueAtDoor(order, lines, parcels), payments);
});
