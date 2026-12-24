import type { RefundBalance, RefundHistory, StaffOrder, StaffPayment } from "@pakshi/staff";

export type Sale = StaffOrder | StaffPayment;

export function refundOutstanding(balance: RefundBalance | null) {
  return !!balance && (balance.pending > 0 || balance.applying);
}

/** The provider confirmed the latest refund, then the buyer's bank sent the money back. */
export function refundSentBack({ attempts }: RefundHistory) {
  const latest = attempts.findLast(({ kind }) => kind === "refund");
  return latest?.status === "failed" && latest.applied;
}

type Receipt =
  | Pick<StaffPayment, "amount" | "giftCard" | "giftReturned" | "balance">
  | Pick<StaffOrder, "amount" | "terms" | "giftReturned" | "balance" | "refunded" | "refunds">;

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

/** What the buyer paid for the goods that came back, until staff have refunded it. */
export function returnedDue(sale: Receipt & Partial<Pick<StaffOrder, "returnedValue">>) {
  const { refunded, refundable } = saleTotals(sale);
  return Math.min(Math.max((sale.returnedValue ?? 0) - refunded, 0), refundable);
}
