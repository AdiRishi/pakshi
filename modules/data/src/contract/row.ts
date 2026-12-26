import * as Schema from "effect/Schema";

/** An entry or a record with its values in wire form, and what `include` added. */
export const Row = Schema.Record(Schema.String, Schema.Json);
export type Row = typeof Row.Type;

/** Its ID, a slug, a private link's token, or the fields of a `unique` rule. */
export const By = Schema.Union([
  Schema.Struct({ id: Schema.String }),
  Schema.Struct({ key: Schema.Record(Schema.String, Schema.Json) }),
]);
