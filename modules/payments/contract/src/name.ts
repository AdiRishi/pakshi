import * as Schema from "effect/Schema";

export const name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(256));
