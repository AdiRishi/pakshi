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
  | Pick<StaffPayment, "amount" | "giftCard" | "balance">
  | Pick<StaffOrder, "amount" | "terms" | "balance" | "refunded" | "refunds">;

export function saleTotals(sale: Receipt) {
  const { amount, balance } = sale;
  const giftCard = "terms" in sale ? sale.terms.giftCard : sale.giftCard;
  const refunded = balance?.refunded ?? ("refunded" in sale ? sale.refunded : 0);
  const full =
    balance?.full ?? ("refunds" in sale && sale.refunds.length > 0 && refunded === amount);
  const total = amount + giftCard;
  const giftPending = full && giftCard > 0 && balance?.applying === true;
  const applied = balance?.attempts.filter((attempt) => attempt.applied) ?? [];
  // The gift card keeps its credit when the bank sends the rest of a full refund back.
  const reversed =
    full || (applied.length > 0 && applied.reduce((sum, item) => sum + item.amount, 0) >= amount);
  const giftReturned = reversed && !giftPending ? giftCard : 0;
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
