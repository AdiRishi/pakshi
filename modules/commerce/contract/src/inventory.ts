import { Schema } from "effect";

import { code, currency, edit, name, positive, revision } from "./common.ts";

export const StockQuery = Schema.Struct({ variantId: name });
export type StockQuery = typeof StockQuery.Type;
export const Stock = Schema.Struct({
  variantId: name,
  onHand: Schema.Natural,
  held: Schema.Natural,
  available: Schema.Natural,
  revision,
});
export type Stock = typeof Stock.Type;
export const AdjustStock = Schema.Struct({
  variantId: name,
  delta: Schema.Union([positive, Schema.Int.check(Schema.isLessThan(0))]),
  reason: name,
  ...edit,
});
export type AdjustStock = typeof AdjustStock.Type;

export const GiftQuery = Schema.Struct({ giftCardId: name });
export type GiftQuery = typeof GiftQuery.Type;
export const GiftCard = Schema.Struct({
  id: name,
  currency,
  balance: Schema.Natural,
  held: Schema.Natural,
  available: Schema.Natural,
  expiresAt: Schema.NullOr(Schema.Natural),
  active: Schema.Boolean,
  revision,
});
export type GiftCard = typeof GiftCard.Type;
export const IssueGiftCard = Schema.Struct({
  id: name,
  code,
  currency,
  amount: positive,
  expiresAt: Schema.optionalKey(Schema.Natural),
  idempotencyKey: name,
});
export type IssueGiftCard = typeof IssueGiftCard.Type;
export const AdjustGiftCard = Schema.Struct({
  giftCardId: name,
  delta: Schema.Int,
  active: Schema.Boolean,
  reason: name,
  revision,
  idempotencyKey: name,
});
export type AdjustGiftCard = typeof AdjustGiftCard.Type;

export const BalanceChange = Schema.Struct({
  kind: Schema.Literals(["adjustment", "issue", "hold", "sale", "release", "refund", "return"]),
  reason: Schema.NullOr(name),
  quoteId: Schema.NullOr(name),
  delta: Schema.Int,
  heldDelta: Schema.Int,
  createdAt: Schema.Natural,
});
export type BalanceChange = typeof BalanceChange.Type;
