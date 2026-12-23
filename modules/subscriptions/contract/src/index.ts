import * as Schema from "effect/Schema";

export const Membership = Schema.Struct({
  agreementId: Schema.String,
  customerId: Schema.String,
  plan: Schema.String,
  status: Schema.Literals(["scheduled", "active", "expired", "cancelled", "refunded"]),
  renews: Schema.BooleanFromBit,
  startsAt: Schema.Natural,
  endsAt: Schema.Natural,
  paidThrough: Schema.NullOr(Schema.Natural),
});

export type Membership = typeof Membership.Type;
