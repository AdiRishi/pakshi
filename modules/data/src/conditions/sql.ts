import type { Where } from "@repo/definition";
import {
  boundFilter,
  conditionsOf,
  fallbackOf,
  isOptional,
  textOf,
  type Test,
  type TestWriter,
} from "@repo/fields";
import * as Predicate from "effect/Predicate";

import { storedValue, type Collection, type StoredField } from "../schema/layout.ts";
import { allOf, literal } from "../schema/text.ts";
import { showIfOf, testsOf } from "./tests.ts";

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

/** An index may hold this text, and SQLite allows no subquery there. */
const asText: TestWriter = {
  one: literal,
  isIn: (value, list) => `${value} IN (${list.map(literal).join(", ")})`,
  has: (list, value) => `instr(${list}, ${literal(JSON.stringify(value))}) > 0`,
};

/** A filter of the definition itself, such as `where` in a capacity. */
export const conditionOf = (collection: Collection, where: Where, alias: string) =>
  allOf(
    conditionsOf(testsOf(collection, where), (name) => valueOf(collection, name, alias), asText),
  );

/** A filter that somebody asks for. `values` belong to the question marks in `text`. */
export const filterOf = (collection: Collection, tests: readonly Test[], alias: string) =>
  boundFilter(tests, (name) => valueOf(collection, name, alias));
