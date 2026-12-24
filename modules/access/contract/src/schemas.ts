import * as Schema from "effect/Schema";

export const AccessProblem = Schema.Struct({
  resource: Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256)),
  checkoutId: Schema.optionalKey(Schema.String.check(Schema.isUUID(4))),
});
export type AccessProblem = typeof AccessProblem.Type;

export const ProblemReport = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["forbidden", "invalid"]) }),
  Schema.Struct({
    status: Schema.Literal("reported"),
    /** Give this to support. It works until `expiresAt`, in Unix milliseconds. */
    reference: Schema.String,
    expiresAt: Schema.Number,
  }),
]);
export type ProblemReport = typeof ProblemReport.Type;
