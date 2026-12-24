import type { PaymentRequest } from "@pakshi/payment-service";
import { currency, Quote, taxClass, TaxMode, TaxRates } from "@repo/quotes";
import { Schema } from "effect";

const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
const positive = Schema.Int.check(Schema.isGreaterThan(0));

export const Terms = Schema.Struct({
  /** The module that priced the quote and holds its goods. Null for an offer, which has no stock. */
  source: Schema.NullOr(name),
  quote: Quote,
  /** The buyer's account, if they had signed in. */
  customerId: Schema.NullOr(name),
  presentation: Schema.Literals(["hosted", "embedded"]),
  returnUrl: Schema.NonEmptyString,
});
export type Terms = typeof Terms.Type;

export const Offer = Schema.Struct({
  title: name,
  /** The price in minor units, such as pence. */
  amount: positive,
  currency,
  taxClass,
  fulfilment: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("access"), resource: name }),
    Schema.Struct({
      kind: Schema.Literal("pass"),
      plan: name,
      periodMonths: positive.check(Schema.isLessThanOrEqualTo(1200)),
      resources: Schema.NonEmptyArray(name),
    }),
    Schema.Struct({ kind: Schema.Literal("order"), collection: name }),
  ]),
});
export type Offer = typeof Offer.Type;

export const OfferTax = Schema.Struct({ mode: TaxMode, rates: TaxRates });
export type OfferTax = typeof OfferTax.Type;

export const Attempt = Schema.Struct({
  buyer: name,
  /** One buyer can open one checkout with each key. */
  idempotencyKey: Schema.NonEmptyString,
  checkoutId: name,
  createdAt: Schema.Natural,
  /** The buyer has until then to pay. */
  expiresAt: Schema.Natural,
  provider: name,
  merchant: name,
  terms: Terms,
});
export type Attempt = typeof Attempt.Type;
export type PurchaseKey = Pick<Attempt, "buyer" | "idempotencyKey">;

export type { CheckoutResult, CheckoutStatus, Confirmation } from "./types.ts";

export function paymentRequest({
  checkoutId,
  createdAt,
  expiresAt,
  terms,
}: Attempt): PaymentRequest {
  const { quote, presentation, returnUrl } = terms;
  const { amount, currency, lines } = quote;
  const [{ title }] = lines;
  return { checkoutId, createdAt, expiresAt, title, amount, currency, presentation, returnUrl };
}
