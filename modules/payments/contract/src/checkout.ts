import { Contact, currency, Quote, taxClass, TaxMode, TaxRates } from "@repo/quotes";
import { Schema } from "effect";

import { name } from "./name.ts";

const positive = Schema.Int.check(Schema.isGreaterThan(0));

export const Presentation = Schema.Literals(["hosted", "embedded"]);

export const Terms = Schema.Struct({
  /** The module that priced the quote and holds its goods. Null for an offer, which has no stock. */
  source: Schema.NullOr(name),
  quote: Quote,
  /** The buyer's account, if they had signed in. */
  customerId: Schema.NullOr(name),
  presentation: Presentation,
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

const embedded = Schema.Literal("embedded");
export const PaymentAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("hosted"), url: Schema.String }),
  Schema.Struct({
    kind: embedded,
    provider: Schema.Literal("stripe"),
    publishableKey: Schema.String,
    clientSecret: Schema.String,
  }),
  Schema.Struct({
    kind: embedded,
    provider: Schema.Literal("razorpay"),
    keyId: Schema.String,
    orderId: Schema.String,
    amount: positive,
    currency,
  }),
  Schema.Struct({ kind: embedded, provider: Schema.Literal("mips"), url: Schema.String }),
  Schema.Struct({
    kind: embedded,
    /** Any other provider names its module and passes on what its own browser code needs. */
    provider: Schema.Literal("other"),
    module: Schema.String,
    values: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite])),
  }),
]);
export type PaymentAction = typeof PaymentAction.Type;

const checkoutId = Attempt.fields.checkoutId;
const Paid = Schema.Struct({
  checkoutId,
  status: Schema.Literal("paid"),
  fulfilment: Schema.Literals(["pending", "fulfilled"]),
  refunded: Schema.Natural,
});
export const CheckoutStatus = Schema.Union([
  Schema.Struct({ checkoutId, status: Schema.Literal("ready"), action: PaymentAction }),
  Schema.Struct({ checkoutId, status: Schema.Literals(["pending", "expired", "rejected"]) }),
  Paid,
]);
export type CheckoutStatus = typeof CheckoutStatus.Type;

export const CheckoutResult = Schema.Union([
  ...CheckoutStatus.members,
  Schema.Struct({
    /** An `incomplete` sale of goods has no name or email address to write to. */
    status: Schema.Literals(["invalid", "incomplete", "unsupported", "conflict", "forbidden"]),
  }),
]);
export type CheckoutResult = typeof CheckoutResult.Type;

export const Confirmation = Schema.Union([
  ...CheckoutResult.members,
  Schema.Struct({
    status: Schema.Literal("blocked"),
    reason: Schema.Literals([
      "invalid",
      "missing",
      "expired",
      "changed",
      "unavailable",
      "conflict",
    ]),
  }),
]);
export type Confirmation = typeof Confirmation.Type;

export const Start = Schema.Struct({
  offer: name,
  idempotencyKey: name,
  presentation: Schema.optionalKey(Presentation),
  recipient: Schema.optionalKey(name),
  subscriber: Schema.optionalKey(name),
  agreementId: Schema.optionalKey(name),
  /** Without it, the account of a signed-in visitor supplies the details. */
  contact: Schema.optionalKey(Contact),
});

/** Names a quote and the module that priced it. */
const quote = { source: name, quoteId: name };
export const Confirm = Schema.Struct({
  ...quote,
  presentation: Schema.optionalKey(Presentation),
});
export const Recovery = Schema.Union([
  Schema.Struct({ idempotencyKey: name }),
  Schema.Struct(quote),
]);
