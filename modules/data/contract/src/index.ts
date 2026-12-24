import {
  checkFields,
  checkGroups,
  checkNames,
  defaultOf,
  FieldGroups,
  Fields,
  Filters,
  isScalarValue,
  Label,
  label,
  OrderBy,
  shownFields,
  When,
} from "@repo/fields";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type * as Data from "./types.ts";

export type * from "./types.ts";

export type DataOptions = Data.DataOptions;
export type GetInput = Data.GetInput;
export type CountInput = Data.CountInput;
export type ListInput = Data.ListInput;
export type Operation = Data.Operation;
export type UniqueRule = Data.UniqueRule;
export type StoredRecord = Data.StoredRecord;
export type RecordPage = Data.RecordPage;
export type CommitResult = Data.CommitResult;

const name = Schema.NonEmptyString;
const names = Schema.Array(name).check(Schema.isUnique());

const direction = Schema.Literals(["asc", "desc"]);

const UniqueRule = Schema.Union([
  names.check(Schema.isNonEmpty()),
  Schema.Struct({
    fields: names.check(Schema.isNonEmpty()),
    when: When,
  }),
]) satisfies Schema.Codec<Data.UniqueRule>;

export const DataOptions = Schema.Struct({
  collections: Schema.Record(
    Schema.String,
    Schema.Struct({
      internal: Schema.optionalKey(Schema.Literal(true)),
      label,
      fields: Fields,
      indexes: Schema.optionalKey(FieldGroups),
      orderBy: Schema.optionalKey(Schema.Record(Schema.String, direction)),
      unique: Schema.optionalKey(Schema.Array(UniqueRule)),
      actions: Schema.optionalKey(
        Schema.Record(
          Schema.String,
          Schema.Struct({
            label: Label,
            confirm: Schema.optionalKey(Label),
            when: Schema.optionalKey(When),
            record: Schema.optionalKey(Schema.Boolean),
            input: Schema.optionalKey(Fields),
          }),
        ),
      ),
    }),
  ),
  published: names,
}) satisfies Schema.Codec<Data.DataOptions>;

const include = Schema.optionalKey(names);

export const GetInput = Schema.Struct({
  collection: name,
  id: Schema.String,
  include,
}) satisfies Schema.Codec<Data.GetInput>;

export const CountInput = Schema.Struct({
  collection: name,
  where: Schema.optionalKey(Filters),
}) satisfies Schema.Codec<Data.CountInput>;

export const ListInput = Schema.Struct({
  ...CountInput.fields,
  orderBy: Schema.optionalKey(OrderBy),
  include,
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  cursor: Schema.optionalKey(Schema.NonEmptyString),
}) satisfies Schema.Codec<Data.ListInput>;

const values = Schema.JsonObject;
const target = { collection: name, id: Schema.NonEmptyString.check(Schema.isMaxLength(256)) };
const condition = {
  ifVersion: Schema.optionalKey(Schema.String),
  if: Schema.optionalKey(Filters),
};

/** Recognises a repeat of the same write. */
const Key = Schema.NonEmptyString.check(Schema.isMaxLength(512));

const operationInput = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    ...target,
    key: Schema.optionalKey(Key),
    values,
  }),
  Schema.Struct({
    type: Schema.Literal("update"),
    ...target,
    ...condition,
    changes: Schema.optionalKey(values),
    by: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  }),
  Schema.Struct({ type: Schema.Literals(["delete", "check"]), ...target, ...condition }),
]);

const isBatch = (
  operations: readonly Data.Operation[],
): operations is readonly [Data.Operation, ...Data.Operation[]] =>
  operations.length > 0 && operations.length <= 50;

/** One change per record keeps every check true until the commit. */
export const Operations = Schema.Array(operationInput)
  .pipe(Schema.refine(isBatch, { message: "A batch saves between 1 and 50 operations." }))
  .check(
    Schema.makeFilter(
      (operations) =>
        new Set(operations.map(({ collection, id }) => JSON.stringify([collection, id]))).size ===
          operations.length || "Change each record only once in a batch.",
    ),
  ) satisfies Schema.Codec<
  readonly [Data.Operation, ...Data.Operation[]],
  readonly Data.Operation[]
>;

export const StoredRecord = Schema.StructWithRest(
  Schema.Struct({
    id: Schema.String,
    version: Schema.String,
    createdAt: Schema.String,
    updatedAt: Schema.String,
  }),
  [Schema.JsonObject],
) satisfies Schema.Codec<Data.StoredRecord>;

export const RecordPage = Schema.Struct({
  items: Schema.Array(StoredRecord),
  nextCursor: Schema.NullOr(Schema.String),
}) satisfies Schema.Codec<Data.RecordPage>;

const problems = Schema.Record(Schema.String, Schema.String);
const operation = Schema.Int;

export const CommitResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), record: Schema.NullOr(StoredRecord) }),
  Schema.Struct({ status: Schema.Literal("exists"), operation, record: StoredRecord }),
  Schema.Struct({ status: Schema.Literal("invalid"), operation, errors: problems }),
  Schema.Struct({ status: Schema.Literals(["missing", "conflict", "unmet"]), operation }),
  Schema.Struct({ status: Schema.Literal("referenced"), operation, by: Schema.optionalKey(name) }),
  Schema.Struct({ status: Schema.Literal("duplicate"), collection: name, fields: names }),
]) satisfies Schema.Codec<Data.CommitResult>;

/** What the site's own code may answer. */
export const ActionReply = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("done"),
    message: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ status: Schema.Literal("refused"), message: Schema.NonEmptyString }),
]);

/** Kinds of field a condition can compare. A moment or a reference is never a state. */
const comparable = new Set(["text", "integer", "number", "boolean", "date", "money", "select"]);

/** `rule` is what has the condition, such as "A unique rule". */
function checkCondition(fields: Fields, collection: string, rule: string, when: Data.When) {
  for (const [name, value] of Object.entries(when)) {
    const path = `${collection}.${name}`;
    const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
    if (!field || !comparable.has(field.type))
      throw new Error(`${rule} cannot depend on ${path}. Use a plain field or a select.`);
    if (!field.required)
      throw new Error(
        `Make ${path} required, with a default if records exist. ${rule} depends on it, and would miss a record without a value.`,
      );
    if (field.type === "select") checkOptions(path, field.options, rule, value);
    else if (Predicate.isObject(value) || !isScalarValue(field, value))
      throw new Error(`${rule} compares ${path} with a value the field does not accept.`);
  }
}

/** Every option needs an answer, so that one added later cannot slip past the rule. */
function checkOptions(
  path: string,
  options: readonly string[],
  rule: string,
  value: Data.Scalar | Readonly<Record<string, boolean>>,
) {
  const listed = options.map((option) => `"${option}"`).join(", ");
  if (!Predicate.isObject(value))
    throw new Error(
      `${path} has the options ${listed}. Say whether each one counts, as true or false.`,
    );
  const missing = options.find((option) => !Object.hasOwn(value, option));
  if (missing !== undefined)
    throw new Error(`Say whether ${path} counts when it is "${missing}". ${rule} depends on it.`);
  const unknown = Object.keys(value).find((option) => !options.includes(option));
  if (unknown !== undefined)
    throw new Error(`${rule} names "${unknown}". ${path} only has the options ${listed}.`);
  if (!Object.values(value).includes(true))
    throw new Error(`${rule} needs at least one option of ${path} that counts.`);
}

/** Studio could neither name the record behind such a field nor offer another one. */
function refuseInternal(
  fields: Fields,
  path: string,
  collections: Data.DataOptions["collections"],
) {
  for (const [name, field] of Object.entries(fields))
    if (!field.internal && field.type === "reference" && collections[field.collection]?.internal)
      throw new Error(
        `Staff see ${path}.${name}, so it cannot point at ${field.collection}, which is internal. Let ${field.collection} point at the other record instead.`,
      );
}

/** Staff add records too, so a field they never see cannot stop them. */
function refuseUnfillable(fields: Fields, collection: string) {
  for (const [name, field] of Object.entries(fields)) {
    if (!field.internal || !field.required || defaultOf(field) !== undefined) continue;
    const remedy = field.unique
      ? "Leave out required: true"
      : "Give it a default, or leave out required: true";
    throw new Error(
      `Staff can add to ${collection}, but they cannot fill in ${collection}.${name}, because it is internal. ${remedy}. If only the site's code adds these records, set internal: true on ${collection} instead.`,
    );
  }
}

/** Nobody publishes a record, so its files are for the site's code to hand out. */
function checkFiles(fields: Fields, path: string, hasMedia: boolean) {
  for (const [name, field] of Object.entries(fields)) {
    if (field.type === "group") checkFiles(field.fields, `${path}.${name}`, hasMedia);
    if (field.type !== "media") continue;
    if (!hasMedia)
      throw new Error(
        `${path}.${name} is a file field, which needs Media. Add media() from @pakshi/media to modules in pakshi.config.ts.`,
      );
    if (!field.private)
      throw new Error(
        `${path}.${name} needs private: true, because nobody publishes a record. For a file that visitors can open, use a collection with publishing: true.`,
      );
  }
}

const systemNames = ["id", "version", "createdAt", "updatedAt"];

export function checkCollections({ collections, published }: Data.DataOptions, hasMedia: boolean) {
  checkNames(Object.keys(collections), "collections");
  if (Object.hasOwn(collections, "batch"))
    throw new Error('Rename the collection "batch". The SDK uses that name.');
  const known = [...Object.keys(collections), ...published];
  for (const [
    collection,
    { internal, fields, indexes, unique = [], actions = {} },
  ] of Object.entries(collections)) {
    checkFields(fields, collection, { collections: known });
    if (!internal) {
      refuseInternal(fields, collection, collections);
      refuseUnfillable(fields, collection);
    } else if (Object.keys(actions).length)
      throw new Error(`Staff cannot see ${collection}, so remove its actions or internal: true.`);
    checkGroups(fields, collection, indexes);
    for (const rule of unique) {
      checkGroups(fields, collection, ["when" in rule ? rule.fields : rule]);
      if ("when" in rule) checkCondition(fields, collection, "A unique rule", rule.when);
    }
    checkNames(Object.keys(actions), collection + ".actions");
    for (const [action, { input = {}, when, record }] of Object.entries(actions)) {
      const path = `${collection}.actions.${action}`;
      if (when && record === false)
        throw new Error(`${path} starts from no record, so remove when or record: false.`);
      if (when) checkCondition(shownFields(fields), collection, `The action ${action}`, when);
      checkFields(input, path, { collections: known });
      const [hidden] = Object.entries(input).filter(([, field]) => field.internal);
      if (hidden) throw new Error(`Staff fill in ${path}.${hidden[0]}, so it cannot be internal.`);
      refuseInternal(input, path, collections);
    }
    checkFiles(fields, collection, hasMedia);
    for (const [field, { localized }] of Object.entries(fields)) {
      const path = `${collection}.${field}`;
      if (systemNames.includes(field)) throw new Error(`Rename ${path}. Every record has its own.`);
      if (localized)
        throw new Error(
          `${path} needs publishing: true on ${collection}. Only published collections have translations.`,
        );
    }
  }
}
