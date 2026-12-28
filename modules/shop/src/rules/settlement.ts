import type { OrderPayment } from "@repo/payments/contract";

import type { LineRow, OrderRow } from "../orders/rows.ts";

/** A free order still has a receipt, even though its amount is zero. */
export function receiptsOf(payments: readonly OrderPayment[]) {
  const receipts = payments.filter(
    ({ state, amount, refunded, isCancelled, isMistaken }) =>
      state === "paid" && !isCancelled && !isMistaken && (amount === 0 || refunded < amount),
  );
  const net = receipts.reduce((sum, { amount, refunded }) => sum + amount - refunded, 0);
  return { receipts, latest: receipts.at(-1), net };
}

export function cashSettlement(
  payments: readonly OrderPayment[],
  lines: readonly LineRow[],
  unit: number,
) {
  const { latest, net } = receiptsOf(payments);
  const due = lines.reduce((sum, line) => sum + line.unbilled_value + line.sent_value, 0);
  // Cancelling part of the order can leave a balance smaller than one cash unit.
  return { latest, covered: net + unit > due ? latest : undefined };
}

type PaymentStep =
  | { readonly kind: "pay"; readonly at: OrderPayment["paidAt"] }
  | { readonly kind: "wait"; readonly until: OrderPayment["until"] }
  | { readonly kind: "cancel"; readonly wasPaid: boolean }
  | { readonly kind: "unchanged" };

export function onlineSettlement(payments: readonly OrderPayment[], total: number) {
  const { latest, net } = receiptsOf(payments);
  const covered = net >= total ? latest : undefined;
  const processing = payments.find(({ state }) => state === "processing");
  const open = payments.find(({ state }) => state === "open");

  function next(order: OrderRow): PaymentStep {
    const unpaid = order.paid_at === null;
    const unchanged = { kind: "unchanged" } as const;
    if (covered) return unpaid ? { kind: "pay", at: covered.paidAt } : unchanged;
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
      return { kind: "cancel", wasPaid: !unpaid || payments.some(({ isMistaken }) => isMistaken) };
    return unchanged;
  }

  return {
    current: covered ?? processing ?? open ?? latest,
    conflictsWithCancellation: Boolean(open || latest),
    place: Boolean(latest || processing),
    holdUntil: open?.until ?? null,
    next,
  };
}
