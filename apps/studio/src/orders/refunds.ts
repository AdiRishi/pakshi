import type { RefundBalance, RefundHistory, StaffOrder, StaffPayment } from "@pakshi/staff";

import { returnedOf } from "./workflow.ts";

export type Sale = StaffOrder | StaffPayment;

export function refundOutstanding(balance: RefundBalance | null) {
  return !!balance && (balance.pending > 0 || balance.applying);
}

export const moduleName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

/** Modules that a paid sale still needs and the site has switched off. */
export function missingModules(
  { delivery, balance, needs }: Pick<Sale, "delivery" | "balance" | "needs">,
  installed: readonly string[],
) {
  const unfinished = delivery === "pending" || delivery === "failed" || balance?.applying;
  if (!unfinished) return [];
  return needs.filter((name) => !installed.includes(name)).map(moduleName);
}

/** Why goods that came back are not in stock yet, or null if they are. */
export function stockProblem(
  { stockReturn, terms }: Pick<StaffOrder, "stockReturn" | "terms">,
  installed: readonly string[],
) {
  if (!stockReturn) return null;
  return terms.stockedBy !== null && !installed.includes(terms.stockedBy) ? "waiting" : stockReturn;
}

/** What to expect once the missing modules are back. */
export function waitingHelp({ delivery, balance }: Pick<Sale, "delivery" | "balance">) {
  if (balance?.applying) return "payments.delivery.refundHelp";
  return delivery === "failed" ? "payments.delivery.failedHelp" : "payments.delivery.waitingHelp";
}

/** What staff must know before they refund again. */
export function refundWarnings({ attempts, unconfirmed }: RefundHistory) {
  const latest = attempts.findLast(({ kind }) => kind === "refund");
  return [
    ...(unconfirmed ? (["orders.refund.unconfirmed"] as const) : []),
    // The provider confirmed it, then the buyer's bank sent the money back.
    ...(latest?.status === "failed" && latest.applied ? (["orders.refund.sentBack"] as const) : []),
    ...(latest?.status === "failed" && !latest.applied && latest.refundId && !latest.settled
      ? (["orders.refund.problem.failed"] as const)
      : []),
  ];
}

type Receipt =
  | Pick<StaffPayment, "amount" | "giftCard" | "giftReturned" | "balance">
  | Pick<
      StaffOrder,
      "amount" | "terms" | "giftReturned" | "balance" | "refunded" | "returned" | "returnedValue"
    >;

export function saleTotals(sale: Receipt) {
  const { amount, balance, giftReturned } = sale;
  const giftCard = "terms" in sale ? sale.terms.giftCard : sale.giftCard;
  const refunded = balance?.refunded ?? ("refunded" in sale ? sale.refunded : 0);
  const full = balance?.full ?? false;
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
