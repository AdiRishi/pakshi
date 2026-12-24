import { Quote } from "@repo/quotes";
import * as Schema from "effect/Schema";

import { Attempt, CheckoutStatus } from "./checkout.ts";

export const PaymentList = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  status: Schema.optionalKey(
    Schema.Literals([
      "pending",
      "paid",
      "undelivered",
      "expired",
      "rejected",
      "refunding",
      "refunded",
      "failed",
    ]),
  ),
  cursor: Schema.optionalKey(Attempt.fields.checkoutId),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
export type PaymentList = typeof PaymentList.Type;

/** Who settled something by hand because the provider did not answer, and when. */
export const Settled = Schema.Struct({ by: Schema.String, at: Schema.Natural });

/** Amounts are in minor units. */
export const RefundBalance = Schema.Struct({
  /** What the buyer has back, including lost disputes. */
  refunded: Schema.Natural,
  /** Refunds and disputes that the provider has not settled. */
  pending: Schema.Natural,
  /** The money is back with the buyer, and the sale has not caught up yet. */
  applying: Schema.Boolean,
  disputed: Schema.Boolean,
  /** A dispute that counted as lost was won after all. */
  overturned: Schema.Boolean,
  full: Schema.Boolean,
  failed: Schema.Boolean,
  /** A refund the provider refused without giving an ID may still have gone through. */
  unconfirmed: Schema.Boolean,
});
export type RefundBalance = typeof RefundBalance.Type;

export const RefundHistory = Schema.Struct({
  ...RefundBalance.fields,
  /** The key of the next refund. Null while staff cannot refund. */
  nextKey: Schema.NullOr(Schema.String),
  attempts: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["refund", "dispute"]),
      createdAt: Schema.Natural,
      refundId: Schema.NullOr(Schema.String),
      status: Schema.Literals(["pending", "succeeded", "failed"]),
      amount: Schema.Natural,
      applied: Schema.Boolean,
      settled: Schema.NullOr(Settled),
    }),
  ),
});
export type RefundHistory = typeof RefundHistory.Type;

/** Something that the provider has not answered about for a day, so staff can settle it by hand. */
export const Unanswered = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("payment") }),
  Schema.Struct({
    kind: Schema.Literals(["refund", "dispute"]),
    reference: Schema.String,
    amount: Schema.Natural,
  }),
]);
export type Unanswered = typeof Unanswered.Type;

/** A failed delivery waits for staff to try again. */
export const Delivery = Schema.Literals(["pending", "failed", "done"]);

const summary = {
  checkoutId: Attempt.fields.checkoutId,
  createdAt: Schema.Natural,
  title: Schema.String,
  /** How many other lines the sale has. */
  others: Schema.Natural,
  contact: Quote.fields.contact,
  amount: Quote.fields.amount,
  currency: Quote.fields.currency,
  status: Schema.Literals(["pending", "paid", "expired", "rejected"]),
  /** Whether the buyer has what they paid for. Null before they pay. */
  delivery: Schema.NullOr(Delivery),
};
export const PaymentPage = Schema.Struct({
  items: Schema.Array(Schema.Struct({ ...summary, balance: RefundBalance })),
  nextCursor: Schema.NullOr(Schema.String),
});
export const PaymentDetail = Schema.Struct({
  ...summary,
  /** When the provider took the money. Null before the buyer pays. */
  paidAt: Schema.NullOr(Schema.Natural),
  paymentId: Schema.NullOr(Schema.String),
  /** Whose dashboard shows this payment. Null if gift credit covered the sale. */
  account: Schema.NullOr(Schema.Struct({ provider: Schema.String, merchant: Schema.String })),
  recipientId: Schema.NullOr(Schema.String),
  giftCard: Schema.Natural,
  giftReturned: Schema.Natural,
  tax: Schema.Natural,
  taxMode: Quote.fields.taxMode,
  hasGoods: Schema.Boolean,
  hasAccess: Schema.Boolean,
  /** The modules that deliver this sale. It waits while one of them is switched off. */
  needs: Schema.Array(Schema.String),
  settled: Schema.NullOr(Settled),
  unanswered: Schema.Array(Unanswered),
  balance: RefundHistory,
});
export type PaymentDetail = typeof PaymentDetail.Type;

export const RefundInput = Schema.Struct({
  checkoutId: Schema.NonEmptyString,
  idempotencyKey: Schema.NonEmptyString.check(Schema.isTrimmed()),
  amount: Schema.Natural,
});
export type RefundInput = typeof RefundInput.Type;

export const RefundResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literals(["invalid", "unpaid", "unsupported", "conflict", "excess"]),
  }),
  Schema.Struct({
    status: Schema.Literals(["pending", "succeeded", "failed"]),
    refunded: Schema.Natural,
  }),
]);
export type RefundResult = typeof RefundResult.Type;

/** What someone saw in the provider's own dashboard. */
export const SettleInput = Schema.Union([
  Schema.Struct({
    checkoutId: Schema.NonEmptyString,
    /** Nobody paid. The checkout closes, and its goods and gift credit are free again. */
    outcome: Schema.Literal("unpaid"),
  }),
  Schema.Struct({
    checkoutId: Schema.NonEmptyString,
    /** The refund or the dispute, from `unanswered`. */
    reference: Schema.NonEmptyString,
    /** Whether the money went back to the buyer. */
    outcome: Schema.Literals(["returned", "kept"]),
  }),
]);
export type SettleInput = typeof SettleInput.Type;

export const SettleResult = Schema.Struct({
  /**
   * `early` means that the provider has answered within the last day. `conflict` means that there
   * is nothing left to settle, or that the module that priced the sale is switched off.
   */
  status: Schema.Literals(["settled", "early", "conflict"]),
});
export type SettleResult = typeof SettleResult.Type;

export const Reconciliation = Schema.Union([
  ...CheckoutStatus.members,
  /** This database has no such checkout, or the provider did not answer. */
  Schema.Struct({ status: Schema.Literals(["missing", "unreachable"]) }),
]);
export type Reconciliation = typeof Reconciliation.Type;
