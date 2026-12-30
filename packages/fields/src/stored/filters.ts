import type { FieldDefinition, Where } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Refusal } from "@repo/module/runtime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { describeValue, holdsMany, toScalar, type Scalar } from "./scalars.ts";

/** One thing that must be true of an entry or an account. A `where` is a list of them. */
export type Test = { readonly name: string } & (
  | { readonly is: Scalar | null }
  | { readonly not: Scalar | null }
  | { readonly in: readonly Scalar[] }
  /** Something else than these. A field that nobody has filled in doesn't count. */
  | { readonly notIn: readonly Scalar[] }
  | { readonly compare: "<" | "<=" | ">" | ">="; readonly to: Scalar }
  | { readonly contains: string }
  | { readonly startsWith: string }
  | { readonly has: Scalar }
);

/** What somebody filters: a collection, or the accounts. */
export interface Filtered {
  readonly language: string;
  readonly name: string;
  /** The names that a filter can use, for a message that lists them. */
  readonly names: readonly string[];
  readonly fieldOf: (name: string) => FieldDefinition | undefined;
}

const comparisons = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
const isComparison = (name: string): name is keyof typeof comparisons =>
  Object.hasOwn(comparisons, name);
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** Lists, pictures and formatted text can't be compared with anything. */
export const isComparable = ({ kind }: FieldDefinition) =>
  ![
    "image",
    "file",
    "transcript",
    "richText",
    "list",
    "blocks",
    "privateLink",
    "link",
    "group",
    "address",
    "json",
    // An amount in rupees is neither more nor less than one in pounds.
    "amount",
    "price",
  ].includes(kind);

/** Reads a `where`, and refuses what would match by accident. */
export const readTests = (
  filtered: Filtered,
  where: Where,
): Result.Result<readonly Test[], Refusal> =>
  Result.map(
    Result.all(Object.entries(where).map(([name, wanted]) => readLine(filtered, name, wanted))),
    (tests) => tests.flat(),
  );

function readLine(
  filtered: Filtered,
  name: string,
  wanted: Json,
): Result.Result<readonly Test[], Refusal> {
  const refuse = (message: string) =>
    Result.fail(
      new Refusal({ code: "invalid", message, collection: filtered.name, fields: [name] }),
    );
  const place = `${filtered.name}.${name}`;
  const field = filtered.fieldOf(name);
  if (!field) return refuse(`There is no ${place} to filter by. Use ${filtered.names.join(", ")}.`);

  const many = holdsMany(field);
  const read = (value: Json) => {
    const scalar = toScalar(field, value, filtered.language);
    return scalar === undefined
      ? refuse(`The filter for ${place} needs ${describeValue(field)}.`)
      : Result.succeed(scalar);
  };
  if (wanted === null) return Result.succeed([{ name, is: null }]);
  const operators = Option.getOrUndefined(readObject(wanted));
  if (!operators || "$date" in operators || "$money" in operators)
    return many
      ? refuse(`${place} holds several values. Filter with { has: ... }.`)
      : Result.map(read(wanted), (is) => [{ name, is }]);
  if (!Object.keys(operators).length)
    return refuse(
      `The filter for ${place} is empty, and that would match everything. Leave it out, or say what to compare with.`,
    );

  return Result.all(
    Object.entries(operators).map(([operator, value]): Result.Result<Test, Refusal> => {
      if (operator === "not" && value === null) return Result.succeed({ name, not: null });
      if (operator === "has" && many) return Result.map(read(value), (has) => ({ name, has }));
      if (!many) {
        if (isComparison(operator))
          return Result.map(read(value), (to) => ({ name, compare: comparisons[operator], to }));
        if (operator === "not") return Result.map(read(value), (not) => ({ name, not }));
        if (operator === "in" && Array.isArray(value))
          return Result.map(Result.all(value.map(read)), (list) => ({ name, in: list }));
        if (operator === "notIn" && Array.isArray(value))
          return Result.map(Result.all(value.map(read)), (list) => ({ name, notIn: list }));
        if (Predicate.isString(value) && isText(field)) {
          if (operator === "contains") return Result.succeed({ name, contains: value });
          if (operator === "startsWith") return Result.succeed({ name, startsWith: value });
        }
      }
      return refuse(
        `The filter for ${place} can't use "${operator}" like this. Use ${many ? "has" : "a value, not, in, notIn, gt, gte, lt, lte, contains or startsWith"}.`,
      );
    }),
  );
}

const isText = ({ kind }: FieldDefinition) => kind === "text" || kind === "slug" || kind === "date";

/** Writes the values of a filter into a statement. It is asked in the order of the text. */
export interface TestWriter {
  readonly letters?: (
    name: string,
    word: string,
    starts: boolean,
    bind: (value: Scalar) => string,
  ) => string;
  readonly one: (value: Scalar) => string;
  readonly isIn: (value: string, list: readonly Scalar[]) => string;
  readonly has: (list: string, value: Scalar) => string;
}

/** Each test as SQL. `valueOf` writes the value of a field, and is asked before the test is. */
export const conditionsOf = (
  tests: readonly Test[],
  valueOf: (name: string) => string,
  { one, isIn, has, letters }: TestWriter,
) =>
  tests.map((test) => {
    if (letters && "contains" in test) return letters(test.name, test.contains, false, one);
    if (letters && "startsWith" in test) return letters(test.name, test.startsWith, true, one);
    const value = valueOf(test.name);
    if ("is" in test) return test.is === null ? `${value} IS NULL` : `${value} = ${one(test.is)}`;
    if ("not" in test)
      return test.not === null ? `${value} IS NOT NULL` : `${value} IS NOT ${one(test.not)}`;
    if ("in" in test) return isIn(value, test.in);
    if ("notIn" in test) return `NOT ${isIn(value, test.notIn)}`;
    if ("compare" in test) return `${value} ${test.compare} ${one(test.to)}`;
    // SQLite in an object limits the pattern of LIKE to 50 bytes.
    if ("contains" in test) return `instr(lower(${value}), lower(${one(test.contains)})) > 0`;
    if ("startsWith" in test) return `instr(lower(${value}), lower(${one(test.startsWith)})) = 1`;
    return has(value, test.has);
  });

/** Resolve the IDs that a staff reader can see before applying any comparison. */
export function projectedReference(
  field: FieldDefinition,
  value: string,
  selection: { readonly text: string; readonly values: readonly Scalar[] },
  bind: (value: Scalar) => string,
) {
  for (const one of selection.values) bind(one);
  if (!holdsMany(field))
    return `(SELECT ref.value FROM json_each(json_array(${value})) ref WHERE ref.value IN (${selection.text}))`;
  return `(WITH links(ids) AS (SELECT ${value})
    SELECT CASE WHEN ids IS NOT NULL THEN (
      SELECT json_group_array(ref.value) FROM json_each(ids) ref WHERE ref.value IN (${selection.text})
    ) END FROM links)`;
}

/** A filter that somebody asks for. `values` belong to the question marks in `text`. */
export function boundFilter(
  tests: readonly Test[],
  valueOf: (name: string, bind: (value: Scalar) => string) => string,
  letters?: TestWriter["letters"],
) {
  const values: Scalar[] = [];
  const one = (value: Scalar) => {
    values.push(value);
    return "?";
  };
  const conditions = conditionsOf(tests, (name) => valueOf(name, one), {
    one,
    ...(letters && { letters }),
    // SQLite in an object binds at most 100 values, so a list travels as one.
    isIn: (value, list) =>
      `${value} IN (SELECT value FROM json_each(${one(JSON.stringify(list))}))`,
    has: (list, value) => `EXISTS (SELECT 1 FROM json_each(${list}) WHERE value = ${one(value)})`,
  });
  return { text: ["1", ...conditions].join(" AND "), values };
}
