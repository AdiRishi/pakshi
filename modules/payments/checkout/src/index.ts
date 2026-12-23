import type { PaymentAction, PaymentRequest } from "@pakshi/payment-service";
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
  provider: name,
  merchant: name,
  terms: Terms,
});
export type Attempt = typeof Attempt.Type;

export type CheckoutStatus = { readonly checkoutId: string } & (
  | { readonly status: "ready"; readonly action: PaymentAction }
  | { readonly status: "pending" | "expired" }
  | {
      readonly status: "paid";
      readonly fulfilment: "pending" | "fulfilled";
      readonly refunded: number;
    }
);

export type CheckoutResult =
  | CheckoutStatus
  | { readonly status: "invalid" | "unsupported" | "conflict" };

export type PaidCheckout = Pick<Attempt, "checkoutId" | "buyer"> &
  Pick<CheckoutInput, "offer" | "fulfilment" | "amount" | "currency"> & {
    readonly paymentId: string;
  };

export function paymentRequest({ checkoutId, createdAt, terms }: Attempt): PaymentRequest {
  const { title, amount, currency, presentation, returnUrl } = terms;
  return { checkoutId, createdAt, title, amount, currency, presentation, returnUrl };
}

export function purchase({ checkoutId, buyer, terms }: Attempt, paymentId: string): PaidCheckout {
  const { offer, amount, currency, fulfilment } = terms;
  return { checkoutId, buyer, offer, amount, currency, fulfilment, paymentId };
}
