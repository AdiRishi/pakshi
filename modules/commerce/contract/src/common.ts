import { currency } from "@repo/quotes";
import { Schema } from "effect";

export { country, currency } from "@repo/quotes";

export const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
export const positive = Schema.Int.check(Schema.isGreaterThan(0));
export const code = name.check(Schema.isMinLength(16));
export const market = { market: name, currency };
export const revision = Schema.String.check(Schema.isUUID(4));
export const edit = { revision: Schema.NullOr(revision), idempotencyKey: name };
