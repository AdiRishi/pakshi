import { type Exact, exact, moneyOf } from "@repo/definition/numbers/server";
import type { OrderPayment } from "@repo/payments/contract";

import type { LineRow, OrderRow } from "../orders/rows.ts";

export function paymentPurpose(
  order: Pick<OrderRow, "pay_by" | "deposit">,
  payment: Pick<OrderPayment, "once">,
) {
  if (order.pay_by === "cash") return "cash";
  if (payment.once !== null) return "balance";
  return order.deposit === null ? "full" : "deposit";
}

export const holdsOrder = (order: OrderRow, disputed: number) =>
  disputed > 0 &&
  order.status === "placed" &&
  ["unsent", "packed", "part_sent"].includes(order.fulfilment_state);

/** Adds up the receipts of one order. It throws if one of them is in another currency. */
function inAll(payments: readonly OrderPayment[], of: (payment: OrderPayment) => Exact) {
  const [first, ...others] = payments.map((payment) => moneyOf(of(payment), payment.currency));
  return first ? first.plus(...others).amount : exact(0);
}

/** A free order still has a receipt, even though its amount is zero. */
export function receiptsOf(payments: readonly OrderPayment[]) {
  return payments.filter(
    ({ state, amount, refunded, isCancelled, isMistaken }) =>
      state === "paid" && !isCancelled && !isMistaken && (amount === 0 || refunded < amount),
  );
}

export function cashSettlement(
  payments: readonly OrderPayment[],
  lines: readonly LineRow[],
  unit: number,
  toCollect: number,
  isLate: (payment: OrderPayment) => boolean,
) {
  const receipts = receiptsOf(payments);
  // A late collection has its own invoice outside the remaining order.
  const active = receipts.filter((payment) => !isLate(payment));
  const net = inAll(active, ({ amount, refunded }) => exact(amount).minus(refunded));
  const due = exact(0).plus(...lines.flatMap((line) => [line.unbilled_value, line.sent_value]));
  // Cancelling part of the order can leave a balance smaller than one cash unit.
  return {
    latest: receipts.at(-1),
    net: net.units,
    covered: toCollect === 0 && net.plus(unit).compare(due) > 0 ? active.at(-1) : undefined,
  };
}

type PaymentStep =
  | { readonly kind: "open_balance"; readonly amount: number }
  | { readonly kind: "hold" }
  | { readonly kind: "pay"; readonly at: OrderPayment["paidAt"] }
  | { readonly kind: "wait"; readonly until: OrderPayment["until"] }
  | { readonly kind: "cancel"; readonly wasPaid: boolean }
  | { readonly kind: "unchanged" };

export function onlineSettlement(payments: readonly OrderPayment[], total: number) {
  // A refund that leaves the order in place is a concession. It cannot increase the agreed balance.
  const receipts = payments.filter((p) => p.state === "paid" && !p.isCancelled && !p.isMistaken);
  const latest = receipts.at(-1);
  const paid = inAll(receipts, ({ amount }) => exact(amount));
  const disputed = inAll(receipts, (p) => exact(p.disputed)).units;
  const covered = paid.compare(total) >= 0 ? latest : undefined;
  const processing = payments.find(({ state }) => state === "processing");
  const open = payments.find(({ state }) => state === "open");

  function next(order: OrderRow): PaymentStep {
    const { deposit } = order;
    if (
      deposit !== null &&
      !order.paid_once &&
      payments.every((p) => p.once === null) &&
      receipts.some((p) => p.refunded === 0 && p.amount === deposit)
    )
      return { kind: "open_balance", amount: exact(total).minus(deposit).units };

    const unpaid = order.paid_at === null;
    const unchanged = { kind: "unchanged" } as const;
    if (holdsOrder(order, disputed))
      return order.released_at === null ? unchanged : { kind: "hold" };
    if (covered)
      return unpaid || order.released_at === null
        ? { kind: "pay", at: order.paid_at ?? covered.paidAt }
        : unchanged;
    if (processing)
      return unpaid && order.pay_until !== null ? { kind: "wait", until: null } : unchanged;

    const canWait = ["unsent", "packed", "part_sent"].includes(order.fulfilment_state);
    if (open) {
      const restart = unpaid ? order.pay_until !== open.until : canWait;
      return restart ? { kind: "wait", until: open.until } : unchanged;
    }
    if (latest) return unchanged;

    const closed = payments.every(({ state, isMistaken }) => state === "closed" || isMistaken);
    if (unpaid || (canWait && closed) || payments.some(({ isCancelled }) => isCancelled))
      return {
        kind: "cancel",
        wasPaid:
          !unpaid || payments.some(({ isMistaken, paidAt }) => isMistaken || paidAt !== null),
      };
    return unchanged;
  }

  return {
    current: covered ?? processing ?? open ?? latest,
    place: Boolean(latest || processing),
    holdUntil: open?.until ?? null,
    next,
  };
}
