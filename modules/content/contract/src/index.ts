import * as Schema from "effect/Schema";

import type * as Content from "./types.ts";

export type * from "./types.ts";

export type ContentConfig = Content.ContentConfig;
export type Field = Content.Field;
export type Values = Content.Values;
export type Write = Content.Write;
export type Decision = Content.Decision;
export type Restore = Content.Restore;
export type Schedule = Content.Schedule;
export type Query = Content.Query;
export type DraftQuery = Content.DraftQuery;

const flag = Schema.optionalKey(Schema.Boolean);
const label = Schema.optionalKey(Schema.NonEmptyString.check(Schema.isTrimmed()));
const options = {
  key: Schema.optionalKey(Schema.NonEmptyString),
  label,
  required: flag,
  localized: flag,
  unique: flag,
};
const fields = Schema.Record(
  Schema.String,
  Schema.suspend((): Schema.Codec<Content.Field> => Field),
).check(Schema.isBetweenProperties(1, 80));
export const Field = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), ...options, multiline: flag }),
  Schema.Struct({
    type: Schema.Literals(["datetime", "number", "boolean", "richText", "media"]),
    ...options,
  }),
  Schema.Struct({
    type: Schema.Literal("reference"),
    ...options,
    collection: Schema.NonEmptyString,
    many: flag,
  }),
  Schema.Struct({ type: Schema.Literal("group"), ...options, fields }),
  Schema.Struct({
    type: Schema.Literal("blocks"),
    ...options,
    blocks: Schema.Record(Schema.String, fields).check(Schema.isMinProperties(1)),
  }),
]);

const collection = Schema.Struct({
  publishing: Schema.Literal(true),
  label,
  fields,
  indexes: Schema.optionalKey(
    Schema.Array(
      Schema.Array(Schema.NonEmptyString).check(Schema.isNonEmpty(), Schema.isUnique()),
    ).check(Schema.isUnique()),
  ),
});

export const ContentConfig = Schema.Struct({
  id: Schema.Literal("content"),
  locales: Schema.Array(Schema.NonEmptyString).check(
    Schema.isBetweenLength(1, 12),
    Schema.isUnique(),
  ),
  defaultLocale: Schema.NonEmptyString,
  collections: Schema.Record(Schema.String, collection).check(Schema.isMinProperties(1)),
}) satisfies Schema.Codec<ContentConfig>;

export const Values = Schema.JsonObject satisfies Schema.Codec<Values>;

const id = Schema.NonEmptyString;
const locale = Schema.NonEmptyString;
const version = Schema.NonEmptyString;
export const Decision = Schema.Struct({ id, locale, version }) satisfies Schema.Codec<Decision>;
export const Schedule = Schema.Struct({
  ...Decision.fields,
  at: Schema.Natural,
}) satisfies Schema.Codec<Schedule>;
export const Restore = Schema.Struct({
  ...Decision.fields,
  revision: Schema.NonEmptyString,
}) satisfies Schema.Codec<Restore>;
export const Write = Schema.Struct({
  id: Schema.optionalKey(id),
  locale,
  version: Schema.optionalKey(version),
  data: Values,
}).check(
  Schema.makeFilter((input) => (input.id === undefined) === (input.version === undefined)),
) satisfies Schema.Codec<Write>;

const cursor = Schema.optionalKey(Schema.NonEmptyString);
export const DraftQuery = Schema.Struct({
  locale,
  q: Schema.optionalKey(Schema.String),
  cursor,
}) satisfies Schema.Codec<DraftQuery>;

const bound = Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite]));
const condition = Schema.Union([
  Schema.String,
  Schema.Finite,
  Schema.Boolean,
  Schema.Struct({ gte: bound, lte: bound }).check(Schema.isMinProperties(1)),
]);

export const Query = Schema.Struct({
  locale: Schema.optionalKey(locale),
  fallback: flag,
  where: Schema.optionalKey(
    Schema.Record(Schema.String, condition).check(Schema.isMaxProperties(15)),
  ),
  orderBy: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Literals(["asc", "desc"])).check(Schema.isMaxProperties(5)),
  ),
  include: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  cursor,
}) satisfies Schema.Codec<Query>;
export { hasMediaFields, isScalar, validateConfig } from "./config.ts";
export { isDate, mediaReferences, validateValues } from "./values.ts";
