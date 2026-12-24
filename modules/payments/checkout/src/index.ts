import type { PaymentRequest } from "@pakshi/payment-service";
import { Schema } from "effect";

const name = Schema.NonEmptyString.check(Schema.isTrimmed());
export const Amount = Schema.Int.check(Schema.isGreaterThan(0));

const Fulfilment = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("access"), customerId: name, resource: name }),
  Schema.Struct({
    kind: Schema.Literal("pass"),
    customerId: name,
    plan: name,
    agreementId: Schema.optionalKey(name),
    resources: Schema.optionalKey(Schema.Array(name).check(Schema.isNonEmpty())),
    startsAt: Schema.Natural,
    endsAt: Schema.Natural,
  }).check(Schema.makeFilter(({ startsAt, endsAt }) => startsAt < endsAt)),
  Schema.Struct({
    kind: Schema.Literal("order"),
    reference: name,
    collection: Schema.optionalKey(Schema.Struct({ title: name, label: name })),
    customerId: Schema.optionalKey(Schema.NullOr(name)),
    recipientId: Schema.optionalKey(Schema.NullOr(name)),
  }),
]);

export const Terms = Schema.Struct({
  offer: name,
  title: name,
  amount: Schema.Natural,
  currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
  presentation: Schema.Literals(["hosted", "embedded"]),
  returnUrl: name,
  fulfilment: Fulfilment,
});

const label = name.check(Schema.isMaxLength(256));
export const Offer = Schema.Struct({
  title: label,
  amount: Amount,
  currency: Terms.fields.currency,
  fulfilment: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("access"), resource: name }),
    Schema.Struct({
      kind: Schema.Literal("pass"),
      plan: name,
      periodMonths: Amount,
      resources: Schema.Array(name).check(Schema.isNonEmpty()),
    }),
    Schema.Struct({ kind: Schema.Literal("order"), collection: label }),
  ]),
});
export type CheckoutOffer = typeof Offer.Type;

const identity = { buyer: name, idempotencyKey: name };
const Input = Schema.Struct({ ...identity, ...Terms.fields, amount: Amount });
export type CheckoutInput = typeof Input.Type;
export type PurchaseKey = Pick<CheckoutInput, keyof typeof identity>;
export const decodeInput = Schema.decodeUnknownOption(Input);
export const sameTerms = Schema.toEquivalence(Terms);

export const Attempt = Schema.Struct({
  ...identity,
  checkoutId: name,
  createdAt: Schema.Natural,
  /** The buyer has until then to pay. */
  expiresAt: Schema.Natural,
  provider: name,
  merchant: name,
  terms: Terms,
});
export type Attempt = typeof Attempt.Type;

export type { CheckoutResult, CheckoutStatus } from "./types.ts";

export type PaidCheckout = Pick<Attempt, "checkoutId" | "buyer" | "createdAt"> &
  Pick<CheckoutInput, "offer" | "fulfilment" | "amount" | "currency"> & {
    readonly paymentId: string;
  };

export function paymentRequest({
  checkoutId,
  createdAt,
  expiresAt,
  terms,
}: Attempt): PaymentRequest {
  const { title, amount, currency, presentation, returnUrl } = terms;
  return { checkoutId, createdAt, expiresAt, title, amount, currency, presentation, returnUrl };
}

export function purchase(
  { checkoutId, buyer, terms, createdAt }: Attempt,
  paymentId: string,
): PaidCheckout {
  const { offer, amount, currency, fulfilment } = terms;
  return { checkoutId, buyer, offer, amount, currency, fulfilment, paymentId, createdAt };
}
