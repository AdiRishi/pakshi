import { Offer, OfferTax, Terms } from "@repo/checkout";
import * as Schema from "effect/Schema";

const path = Schema.String.check(
  Schema.isPattern(/^\/(?!\/)[^\\#\s]*$/u),
  Schema.isMaxLength(1024),
);
const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));

export const PaymentsConfig = Schema.Struct({
  id: Schema.Literal("payments"),
  offers: Schema.Record(name, Offer),
  tax: OfferTax,
  presentation: Terms.fields.presentation,
  returnPath: path,
});

export const OrdersConfig = Schema.Struct({
  id: Schema.Literal("orders"),
  path: path.check(Schema.isPattern(/^[^?]+$/u)),
});
export const CommerceConfig = Schema.Struct({ id: Schema.Literal("commerce") });
export const AccessConfig = Schema.Struct({ id: Schema.Literal("access") });
export const SubscriptionsConfig = Schema.Struct({ id: Schema.Literal("subscriptions") });

export const AccessProblem = Schema.Struct({
  resource: name,
  checkoutId: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
});

export const Start = Schema.Struct({
  offer: name,
  idempotencyKey: name,
  presentation: Schema.optionalKey(Terms.fields.presentation),
  recipient: Schema.optionalKey(name),
  subscriber: Schema.optionalKey(name),
  agreementId: Schema.optionalKey(name),
});

export const Recovery = Schema.Union([
  Schema.Struct({ idempotencyKey: name }),
  Schema.Struct({ quoteId: name }),
]);

export const Confirm = Schema.Struct({
  quoteId: name,
  presentation: Schema.optionalKey(Terms.fields.presentation),
});
