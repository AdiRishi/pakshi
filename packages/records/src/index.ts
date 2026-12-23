import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DataConfig as Config } from "./types.js";

export type * from "./types.js";
const validNames = Schema.makeFilter(
  (input: Config["collections"] | Config["collections"][string]["fields"]) => {
    const invalid = Object.keys(input).find((name) => !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/u.test(name));
    if (invalid !== undefined)
      return { path: [invalid], issue: "Invalid collection or field name" };
  },
);
const type = Schema.Literals(["text", "integer", "date", "dates"]);
const field = Schema.Union([
  type,
  Schema.Struct({
    type,
    optional: Schema.optionalKey(Schema.Boolean),
    editable: Schema.optionalKey(Schema.Boolean),
  }),
]);
export const DataConfig = Schema.Struct({
  id: Schema.Literal("data"),
  collections: Schema.Record(
    Schema.String,
    Schema.Struct({
      label: Schema.NonEmptyString,
      fields: Schema.Record(Schema.String, field).check(
        Schema.isBetweenProperties(1, 40),
        validNames,
      ),
      managed: Schema.Record(Schema.String, type)
        .check(Schema.isMaxProperties(40), validNames)
        .pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    }),
  ).check(Schema.isMinProperties(1), validNames),
}) satisfies Schema.Codec<Config>;
export type DataConfig = Config;

export { makeRecords, recordTable } from "./store.js";
