import * as Schema from "effect/Schema";

/** One pass of the signed-in visitor. Times are in Unix milliseconds. */
export const Pass = Schema.Struct({
  /** The first checkout ID of the pass. Renewals refer to it. */
  agreementId: Schema.String,
  plan: Schema.String,
  /** An `ended` pass was refunded, or staff ended it before its time. */
  status: Schema.Literals(["scheduled", "active", "expired", "ended"]),
  /** Whether the visitor can still pay for another period. */
  renews: Schema.Boolean,
  startsAt: Schema.Natural,
  endsAt: Schema.Natural,
  /** When the last paid period ends. Null once nothing is left to use. */
  paidThrough: Schema.NullOr(Schema.Natural),
});
export type Pass = typeof Pass.Type;
