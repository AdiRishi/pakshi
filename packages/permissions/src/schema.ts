import * as Schema from "effect/Schema";

export const Grants = Schema.Array(Schema.NonEmptyString).check(Schema.isUnique());
