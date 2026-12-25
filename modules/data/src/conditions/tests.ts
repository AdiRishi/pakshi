import type { FieldDefinition, Json, Where } from "@repo/definition";
import { Refusal } from "@repo/runtime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { describeValue, toScalar, type Scalar } from "../values/scalars.ts";

/** One thing that must be true of an entry. A `where` is a list of them. */
export type Test = { readonly name: string } & (
  | { readonly is: Scalar | null }
  | { readonly not: Scalar | null }
  | { readonly in: readonly Scalar[] }
  | { readonly compare: "<" | "<=" | ">" | ">="; readonly to: Scalar }
  | { readonly contains: string }
  | { readonly has: Scalar }
);

const comparisons = { gt: ">", gte: ">=", lt: "<", lte: "<=" } as const;
const isComparison = (name: string): name is keyof typeof comparisons =>
  Object.hasOwn(comparisons, name);
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

const system = new Map<string, FieldDefinition>(
  Object.entries({
    id: { kind: "text" },
    version: { kind: "text" },
    createdAt: { kind: "datetime" },
    updatedAt: { kind: "datetime" },
    publishedAt: { kind: "datetime" },
    deletedAt: { kind: "datetime" },
    accountId: { kind: "text", optional: true },
    paymentId: { kind: "text", optional: true },
  } as const),
);

/** The names that a filter or an order can use. Lists, pictures and formatted text aren't there. */
export function comparable(collection: Collection, name: string): FieldDefinition | undefined {
  if (collection.system.get(name) !== undefined) return system.get(name);
  const field = collection.fields.get(name)?.field;
  return field && isComparable(field) ? field : undefined;
}
const isComparable = ({ kind }: FieldDefinition) =>
  !["image", "file", "transcript", "richText", "list", "blocks", "privateLink"].includes(kind);

/** Reads a `where`, and refuses what would match by accident. */
export const readWhere = (
  collection: Collection,
  where: Where,
): Result.Result<readonly Test[], Refusal> =>
  Result.map(
    Result.all(Object.entries(where).map(([name, wanted]) => readLine(collection, name, wanted))),
    (tests) => tests.flat(),
  );

function readLine(
  collection: Collection,
  name: string,
  wanted: Json,
): Result.Result<readonly Test[], Refusal> {
  const refuse = (message: string) =>
    Result.fail(
      new Refusal({ code: "invalid", message, collection: collection.name, fields: [name] }),
    );
  const place = `${collection.name}.${name}`;
  const field = comparable(collection, name);
  if (!field) {
    const names = [...collection.fields.keys(), "id"].filter((one) => comparable(collection, one));
    return refuse(`There is no ${place} to filter by. Use ${names.join(", ")}.`);
  }

  const many = holdsMany(field);
  const read = (value: Json) => {
    const scalar = toScalar(field, value);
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
        if (operator === "contains" && Predicate.isString(value) && isText(field))
          return Result.succeed({ name, contains: value });
      }
      return refuse(
        `The filter for ${place} can't use "${operator}" like this. Use ${many ? "has" : "a value, not, in, gt, gte, lt, lte or contains"}.`,
      );
    }),
  );
}

const isText = ({ kind }: FieldDefinition) => kind === "text" || kind === "slug" || kind === "date";

/** A filter from the definition, which `prepare` has already checked. */
export const testsOf = (collection: Collection, where: Where) =>
  Result.getOrThrow(readWhere(collection, where));

/** Whether a field of content is hidden depends on others, and those can be hidden as well. */
export const showIfOf = (collection: Collection, name: string): Where | undefined =>
  isContent(collection.definition) ? collection.definition.showIf?.[name] : undefined;
