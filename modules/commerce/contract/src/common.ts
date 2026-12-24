import { Schema } from "effect";

export const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
/** Lowercase, so a region's rate and the variants that need it can't differ by capitals. */
export const taxClass = name.check(Schema.isLowercased());
export const positive = Schema.Int.check(Schema.isGreaterThan(0));
export const currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u));
export const country = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u));
export const code = name.check(Schema.isMinLength(16));
export const market = { market: name, currency };
export const revision = Schema.String.check(Schema.isUUID(4));
export const edit = { revision: Schema.NullOr(revision), idempotencyKey: name };
