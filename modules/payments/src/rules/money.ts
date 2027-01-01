import { exact, sumOf } from "@repo/definition/numbers/server";

import type { Refund } from "../books/rows.ts";

/** Money that a payment has now. It lies on the card or account of `source`. */
export interface Holding {
  /** The payment that brought it. After a change of plan that can be an older one. */
  readonly source: string;
  readonly amount: number;
}

export const totalOf = (parts: readonly { readonly amount: number }[]) =>
  sumOf(parts.map(({ amount }) => amount));

/** Money taken outside Pakshi, less what settled a refund already in the books. */
export const takenOutside = (refunds: readonly Refund[]) =>
  totalOf(refunds.flatMap(({ took }) => took.filter(({ refund }) => refund === null)));

export const refundAmounts = (refunds: readonly Refund[]) => ({
  goingBack: totalOf(refunds.filter((one) => one.state !== "done")),
  disputed: takenOutside(refunds.filter((one) => one.kind === "dispute")),
});

export const confirmedRefund = ({
  refunded,
  disputed,
  goingBack,
}: {
  readonly refunded: number;
  readonly disputed: number;
  readonly goingBack: number;
}) => exact(refunded).minus(disputed, goingBack).units;

/** Reserved refunds still belong to the receipt until the bank confirms them. */
export const retainedAmount = (amount: number, refunded: number, goingBack: number) =>
  exact(amount).minus(refunded).plus(goingBack).units;

/** Takes an amount out of these holdings, the first ones first. There must be enough. */
export function take(holdings: readonly Holding[], amount: number): readonly Holding[] {
  let missing = amount;
  return holdings.flatMap(({ source, amount: there }) => {
    const part = Math.min(there, missing);
    missing = exact(missing).minus(part).units;
    return part > 0 ? [{ source, amount: part }] : [];
  });
}

/** Whether all of a payment went back. For one of nothing, whether somebody cancelled it. */
export const isGivenBack = ({
  amount,
  refunded,
  cancelledAt,
}: {
  readonly amount: number;
  readonly refunded: number;
  readonly cancelledAt: number | null;
}) => (amount > 0 ? refunded >= amount : cancelledAt !== null);
