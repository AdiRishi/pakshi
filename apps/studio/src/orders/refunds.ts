import type { RefundBalance, RefundHistory, StaffOrder, StaffPayment } from "@pakshi/staff";

import { returnedOf } from "./workflow.ts";

export type Sale = StaffOrder | StaffPayment;

export function refundOutstanding(balance: RefundBalance | null) {
  return !!balance && (balance.pending > 0 || balance.applying);
}

/** What staff must know before they refund again. */
export function refundWarnings({ attempts, unconfirmed }: RefundHistory) {
  const latest = attempts.findLast(({ kind }) => kind === "refund");
  return [
    ...(unconfirmed ? (["orders.refund.unconfirmed"] as const) : []),
    // The provider confirmed it, then the buyer's bank sent the money back.
    ...(latest?.status === "failed" && latest.applied ? (["orders.refund.sentBack"] as const) : []),
    ...(latest?.status === "failed" && !latest.applied && latest.refundId
      ? (["orders.refund.problem.failed"] as const)
      : []),
  ];
}

type Receipt =
  | Pick<StaffPayment, "amount" | "giftCard" | "giftReturned" | "balance">
  | Pick<
      StaffOrder,
      | "amount"
      | "terms"
      | "giftReturned"
      | "balance"
      | "refunded"
      | "refunds"
      | "returned"
      | "returnedValue"
    >;

export function saleTotals(sale: Receipt) {
  const { amount, balance, giftReturned } = sale;
  const giftCard = "terms" in sale ? sale.terms.giftCard : sale.giftCard;
  const refunded = balance?.refunded ?? ("refunded" in sale ? sale.refunded : 0);
  const full =
    balance?.full ?? ("refunds" in sale && sale.refunds.length > 0 && refunded === amount);
  const total = amount + giftCard;
  const giftPending = full && giftCard > giftReturned && balance?.applying === true;
  return {
    total,
    giftCard,
    giftReturned,
    giftPending,
    retained: total - refunded - giftReturned,
    refunded,
    refundable: amount - refunded - (balance?.pending ?? 0),
    full,
  };
}

/** Undefined if paying for the goods that came back would also reverse what the customer kept. */
export function suggestedRefund(sale: Receipt) {
  const { refunded, refundable } = saleTotals(sale);
  if (!("returned" in sale) || sale.returned.length === 0) return refundable;
  const due = Math.max(sale.returnedValue - refunded, 0);
  const everything = sale.terms.lines.every(
    (line) => returnedOf(sale, line.variantId) === line.quantity,
  );
  if (everything) return Math.min(due || refundable, refundable);
  return due > 0 && due < refundable ? due : undefined;
}
