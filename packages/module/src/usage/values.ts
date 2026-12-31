import * as Schema from "effect/Schema";

export const nonnegative = Schema.is(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));
export const currencyCode = Schema.is(Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/)));
export const decimal = Schema.is(
  Schema.String.check(Schema.isMaxLength(100), Schema.isPattern(/^\d+(\.\d+)?$/)),
);
