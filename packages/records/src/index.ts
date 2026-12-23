import * as Schema from "effect/Schema";

import type { DataConfig as Config } from "./types.js";

export type * from "./types.js";
const identifier = Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/u));
const fields = Schema.Record(
  identifier,
  Schema.Literals(["text", "integer", "date", "dates"]),
).check(Schema.isBetweenProperties(1, 40));
export const DataConfig = Schema.Struct({
  id: Schema.Literal("data"),
  collections: Schema.Record(
    identifier,
    Schema.Struct({
      label: Schema.NonEmptyString,
      fields,
      managed: fields,
    }),
  ).check(Schema.isMinProperties(1)),
}) satisfies Schema.Codec<Config>;
export type DataConfig = Config;

export { makeRecords, recordTable } from "./store.js";
