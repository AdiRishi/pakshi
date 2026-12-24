import * as Schema from "effect/Schema";

import type * as Query from "./query.ts";
import type * as Types from "./types.ts";

const flag = Schema.optionalKey(Schema.Boolean);
const words = Schema.NonEmptyString.check(Schema.isTrimmed());
export const Label = Schema.Union([
  words,
  Schema.StructWithRest(Schema.Struct({ en: words }), [Schema.Record(Schema.String, words)]),
]) satisfies Schema.Codec<Types.Label>;
export const label = Schema.optionalKey(Label);
const options = {
  key: Schema.optionalKey(Schema.NonEmptyString),
  label,
  description: label,
  required: flag,
  unique: flag,
  localized: flag,
  readOnly: flag,
  internal: flag,
};
const plain = Schema.optionalKey(Schema.String);
const amount = Schema.optionalKey(Schema.Finite);
const length = Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0)));
const choices = Schema.NonEmptyArray(Schema.NonEmptyString).check(Schema.isUnique());
const select = { type: Schema.Literal("select"), options: choices };
const item = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["text", "integer", "number", "date", "datetime"]) }),
  Schema.Struct(select),
]) satisfies Schema.Codec<Types.ListItem>;

/** Such as `application/pdf` or `audio/*`. */
const FileType = Schema.String.check(
  Schema.isPattern(/^(?:\*|[a-z0-9]+)\/(?:\*|[a-z0-9.+-]+)$/u, {
    message: "Use a type such as application/pdf or audio/*.",
  }),
);

export const Fields = Schema.Record(
  Schema.String,
  Schema.suspend((): Schema.Codec<Types.Field> => Field),
).check(Schema.isBetweenProperties(1, 80));

export const Field = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("text"),
    ...options,
    multiline: flag,
    minLength: length,
    maxLength: length,
    default: plain,
  }),
  Schema.Struct({
    type: Schema.Literals(["integer", "number"]),
    ...options,
    min: amount,
    max: amount,
    default: amount,
  }),
  Schema.Struct({ type: Schema.Literal("boolean"), ...options, default: flag }),
  Schema.Struct({
    type: Schema.Literals(["date", "datetime"]),
    ...options,
    min: plain,
    max: plain,
    default: plain,
  }),
  Schema.Struct({ type: Schema.Literal("richText"), ...options }),
  Schema.Struct({
    type: Schema.Literal("media"),
    ...options,
    accept: Schema.optionalKey(Schema.NonEmptyArray(FileType)),
    private: flag,
  }),
  Schema.Struct({
    ...options,
    ...select,
    optionLabels: Schema.optionalKey(Schema.Record(Schema.String, Label)),
    emptyLabel: Schema.optionalKey(Label),
    default: plain,
  }),
  Schema.Struct({
    type: Schema.Literal("money"),
    ...options,
    currency: Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/u)),
    min: amount,
    max: amount,
    default: amount,
  }),
  Schema.Struct({
    type: Schema.Literal("reference"),
    ...options,
    collection: Schema.NonEmptyString,
    many: flag,
  }),
  Schema.Struct({ type: Schema.Literal("list"), ...options, of: item }),
  Schema.Struct({ type: Schema.Literal("group"), ...options, fields: Fields }),
  Schema.Struct({
    type: Schema.Literal("blocks"),
    ...options,
    blocks: Schema.Record(Schema.String, Fields).check(Schema.isMinProperties(1)),
  }),
]);

export type Field = Types.Field;
export type Fields = Types.Fields;

const scalar = Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]);
export const When = Schema.Record(
  Schema.String,
  Schema.Union([scalar, Schema.Record(Schema.String, Schema.Boolean)]),
).check(Schema.isMinProperties(1)) satisfies Schema.Codec<Query.When>;

const bound = Schema.optionalKey(scalar);
export const Filters = Schema.Record(
  Schema.String,
  Schema.NullOr(
    Schema.Union([
      scalar,
      Schema.Struct({
        gt: bound,
        gte: bound,
        lt: bound,
        lte: bound,
        in: Schema.optionalKey(Schema.Array(scalar)),
        contains: Schema.optionalKey(Schema.NonEmptyString),
        empty: Schema.optionalKey(Schema.Literal(true)),
      }).check(Schema.isMinProperties(1)),
    ]),
  ),
).check(Schema.isMaxProperties(15)) satisfies Schema.Codec<Query.Filters>;

export const OrderBy = Schema.Record(Schema.String, Schema.Literals(["asc", "desc"])).check(
  Schema.isMaxProperties(5),
) satisfies Schema.Codec<Query.OrderBy>;

/** Groups of field names that share an index or a rule. */
export const FieldGroups = Schema.Array(
  Schema.Array(Schema.NonEmptyString).check(Schema.isNonEmpty(), Schema.isUnique()),
).check(Schema.isUnique());
