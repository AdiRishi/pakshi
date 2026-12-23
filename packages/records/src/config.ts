import { storageKey } from "@repo/fields";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DataConfig as Config } from "./types.js";

const namePattern = /^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/u;
const validNames = Schema.makeFilter(
  (input: Config["collections"] | Config["collections"][string]["fields"]) => {
    const invalid = Object.keys(input).find((name) => !namePattern.test(name));
    if (invalid !== undefined)
      return { path: [invalid], issue: "Invalid collection or field name" };
  },
);
const type = Schema.Literals(["text", "integer", "date", "dates"]);
const options = { type, key: Schema.optionalKey(Schema.NonEmptyString) };
const field = Schema.Union([
  type,
  Schema.Struct({
    ...options,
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
      managed: Schema.Record(Schema.String, Schema.Union([type, Schema.Struct(options)]))
        .check(Schema.isMaxProperties(40), validNames)
        .pipe(Schema.withDecodingDefaultKey(Effect.succeed({}))),
    }),
  ).check(Schema.isMinProperties(1), validNames),
}) satisfies Schema.Codec<Config>;
export type DataConfig = Config;

export function validateRecords(config: DataConfig) {
  for (const [collection, { fields, managed = {} }] of Object.entries(config.collections)) {
    const keys = new Set<string>();
    for (const [name, field] of [...Object.entries(fields), ...Object.entries(managed)]) {
      if (Object.hasOwn(fields, name) && Object.hasOwn(managed, name))
        throw new Error(`${collection}.${name} cannot be both visitor and staff managed.`);
      const key = storageKey(name, field);
      if (!namePattern.test(key)) throw new Error(`Invalid storage key at ${collection}.${name}.`);
      if (keys.has(key)) throw new Error(`${collection}.${name} repeats storage key "${key}".`);
      keys.add(key);
    }
  }
}
