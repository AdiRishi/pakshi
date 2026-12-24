import { Quote } from "@repo/quotes";
import * as Schema from "effect/Schema";

import { Attempt, CheckoutStatus } from "./checkout.ts";

export const PaymentList = Schema.Struct({
  q: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  status: Schema.optionalKey(
    Schema.Literals(["pending", "paid", "expired", "rejected", "refunding", "refunded", "failed"]),
  ),
  cursor: Schema.optionalKey(Attempt.fields.checkoutId),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
export type PaymentList = typeof PaymentList.Type;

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
    }),
  ),
});
export type RefundHistory = typeof RefundHistory.Type;

/** A failed delivery waits for staff to try again. */
export const Delivery = Schema.Literals(["pending", "failed", "done"]);

const summary = {
  checkoutId: Attempt.fields.checkoutId,
  createdAt: Schema.Natural,
  title: Schema.String,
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
  paymentId: Schema.NullOr(Schema.String),
  recipientId: Schema.NullOr(Schema.String),
  giftCard: Schema.Natural,
  giftReturned: Schema.Natural,
  tax: Schema.Natural,
  taxMode: Quote.fields.taxMode,
  hasGoods: Schema.Boolean,
  hasAccess: Schema.Boolean,
  /** The modules that deliver this sale. It waits while one of them is switched off. */
  needs: Schema.Array(Schema.String),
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

export const Reconciliation = Schema.Union([
  ...CheckoutStatus.members,
  /** This database has no such checkout, or the provider did not answer. */
  Schema.Struct({ status: Schema.Literals(["missing", "unreachable"]) }),
]);
export type Reconciliation = typeof Reconciliation.Type;
