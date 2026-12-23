import type { RefundBalance, StaffOrder, StaffPayment } from "@pakshi/staff";

export type Sale = StaffOrder | StaffPayment;

export function refundOutstanding(balance: RefundBalance | null) {
  return !!balance && (balance.pending > 0 || balance.applying);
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
  const giftReturned = full && !giftPending ? giftCard : 0;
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
