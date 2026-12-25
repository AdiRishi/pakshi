import * as Schema from "effect/Schema";

/** What makes a variant, such as `{ Size: "S" }`, in one column. */
export const OptionsText = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
export const readOptions = Schema.decodeSync(OptionsText);
export const writeOptions = Schema.encodeSync(OptionsText);
