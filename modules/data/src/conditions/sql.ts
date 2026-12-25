import type { Where } from "@repo/definition";
import { fallbackOf, isOptional, textOf, type Scalar } from "@repo/fields";
import * as Predicate from "effect/Predicate";

import { storedValue, type Collection, type StoredField } from "../schema/layout.ts";
import { allOf, literal } from "../schema/text.ts";
import { showIfOf, testsOf, type Test } from "./tests.ts";

/**
 * The value of a field as this release reads it: with the default for an entry that was saved
 * without it, and empty while `showIf` hides it. An index uses the same text, so SQLite finds it.
 */
export function valueOf(collection: Collection, name: string, alias: string): string {
  const system = collection.system.get(name);
  if (system !== undefined) return `${alias}.${system}`;
  const stored = collection.fields.get(name);
  if (!stored) throw new Error(`${collection.name} has no field ${name}.`);
  const value = withFallback(stored, alias);
  const showIf = showIfOf(collection, name);
  if (!showIf) return value;
  return `CASE WHEN ${conditionOf(collection, showIf, alias)} THEN ${value} END`;
}

function withFallback(stored: StoredField, alias: string) {
  const { field } = stored;
  const value = storedValue(stored, alias);
  if (field.kind === "slug") return `coalesce(${value}, ${alias}.id)`;
  const fallback = isOptional(field) ? undefined : fallbackOf(field);
  if (fallback === undefined) return value;
  if (field.kind === "text" && Predicate.isObject(fallback)) {
    const texts = Object.entries(fallback).map(
      ([language, text]) => `WHEN ${literal(language)} THEN ${literal(textOf(text))}`,
    );
    return `coalesce(${value}, CASE ${alias}.language ${texts.join(" ")} END)`;
  }
  const isScalar = Predicate.isString(fallback) || Predicate.isNumber(fallback);
  return `coalesce(${value}, ${literal(isScalar ? fallback : JSON.stringify(fallback))})`;
}

/** Writes the values of a filter into a statement. It is asked in the order of the text. */
interface Writer {
  readonly one: (value: Scalar) => string;
  readonly isIn: (value: string, list: readonly Scalar[]) => string;
  readonly has: (list: string, value: Scalar) => string;
}

/** An index may hold this text, and SQLite allows no subquery there. */
const asText: Writer = {
  one: literal,
  isIn: (value, list) => `${value} IN (${list.map(literal).join(", ")})`,
  has: (list, value) => `instr(${list}, ${literal(JSON.stringify(value))}) > 0`,
};

/** A filter of the definition itself, such as `when` in a capacity. */
export const conditionOf = (collection: Collection, where: Where, alias: string) =>
  testsToSql(collection, testsOf(collection, where), alias, asText);

/** A filter that somebody asks for. `values` belong to the question marks in `text`. */
export function filterOf(collection: Collection, tests: readonly Test[], alias: string) {
  const values: Scalar[] = [];
  const one = (value: Scalar) => {
    values.push(value);
    return "?";
  };
  const text = testsToSql(collection, tests, alias, {
    one,
    // D1 binds at most 100 values, so a list travels as one.
    isIn: (value, list) =>
      `${value} IN (SELECT value FROM json_each(${one(JSON.stringify(list))}))`,
    has: (list, value) => `EXISTS (SELECT 1 FROM json_each(${list}) WHERE value = ${one(value)})`,
  });
  return { text, values };
}

const testsToSql = (
  collection: Collection,
  tests: readonly Test[],
  alias: string,
  { one, isIn, has }: Writer,
) =>
  allOf(
    tests.map((test) => {
      const value = valueOf(collection, test.name, alias);
      if ("is" in test) return test.is === null ? `${value} IS NULL` : `${value} = ${one(test.is)}`;
      if ("not" in test)
        return test.not === null ? `${value} IS NOT NULL` : `${value} IS NOT ${one(test.not)}`;
      if ("in" in test) return isIn(value, test.in);
      if ("compare" in test) return `${value} ${test.compare} ${one(test.to)}`;
      // D1 limits the pattern of LIKE to 50 bytes.
      if ("contains" in test) return `instr(lower(${value}), lower(${one(test.contains)})) > 0`;
      return has(value, test.has);
    }),
  );
