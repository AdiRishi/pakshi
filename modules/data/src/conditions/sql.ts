import { foldText, type FieldDefinition, type Where, isOptional } from "@repo/definition";
import {
  boundFilter,
  conditionsOf,
  fallbackOf,
  foldedIn,
  searchPhrase,
  type Scalar,
  type Test,
  type TestWriter,
} from "@repo/fields";
import * as Predicate from "effect/Predicate";

import { storedValue, type Collection, type StoredField } from "../schema/layout.ts";
import { allOf, identifier, literal } from "../schema/text.ts";
import { showIfOf, testsOf } from "./tests.ts";

/**
 * The value of a field as this release reads it: with the default for an entry that was saved
 * without it, and empty while `showIf` hides it. An index uses the same text, so SQLite finds it.
 */
export function valueOf(
  collection: Collection,
  name: string,
  alias: string,
  folded = false,
): string {
  const system = collection.system.get(name);
  if (system !== undefined) return folded ? `lower(${alias}.${system})` : `${alias}.${system}`;
  const stored = collection.fields.get(name);
  if (!stored) throw new Error(`${collection.name} has no field ${name}.`);
  const value = withFallback(stored, alias, folded);
  const showIf = showIfOf(collection, name);
  if (!showIf) return value;
  return `CASE WHEN ${conditionOf(collection, showIf, alias)} THEN ${value} END`;
}

function withFallback(stored: StoredField, alias: string, folded: boolean) {
  const { field } = stored;
  const value = folded
    ? `(${alias}.folded ->> ${literal(`$."${stored.key}"`)})`
    : storedValue(stored, alias);
  const asRead = (text: string) => literal(folded ? foldText(text) : text);
  if (field.kind === "slug")
    return `coalesce(${value}, ${folded ? `lower(${alias}.id)` : `${alias}.id`})`;
  const fallback = isOptional(field) ? undefined : fallbackOf(field);
  if (fallback === undefined) return value;
  if (field.kind === "text" && field.default instanceof Object) {
    const texts = Object.entries(field.default).map(
      ([language, text]) => `WHEN ${literal(language)} THEN ${asRead(text)}`,
    );
    return `coalesce(${value}, CASE ${alias}.language ${texts.join(" ")} END)`;
  }
  if (Predicate.isString(fallback)) return `coalesce(${value}, ${asRead(fallback)})`;
  const isScalar = Predicate.isNumber(fallback);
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
    conditionsOf(testsOf(collection, where), (name) => valueOf(collection, name, alias), {
      ...asText,
      letters: lettersOf(collection, alias),
    }),
  );

/** A filter that somebody asks for. `values` belong to the question marks in `text`. */
export function filterOf(
  collection: Collection,
  tests: readonly Test[],
  alias: string,
  project?: (name: string, value: string, bind: (value: Scalar) => string) => string,
) {
  let byRow = false;
  const filter = boundFilter(
    tests,
    (name, bind) => {
      const value = valueOf(collection, name, alias);
      return project ? project(name, value, bind) : value;
    },
    lettersOf(collection, alias, () => {
      byRow = true;
    }),
  );
  return { ...filter, byRow };
}

/** A default can match even where nobody has ever saved it. */
export function defaultMatches(field: FieldDefinition, word: string) {
  if (!("default" in field)) return false;
  const value = field.default;
  if (typeof value === "string") return foldText(value).includes(word);
  return (
    field.kind === "text" &&
    field.default instanceof Object &&
    Object.values(field.default).some((text) => foldText(text).includes(word))
  );
}

/** The index covers all fields and languages. Only a match in the chosen value counts. */
export function candidates(
  collection: Collection,
  alias: string,
  word: string,
  bind: (value: string) => string,
) {
  const phrase = searchPhrase(word);
  if (collection.isPreview || !phrase) return undefined;
  const index = identifier(foldedIn(collection.isDrafts ? "pakshi_entries" : collection.table));
  const row = collection.isDrafts || collection.readIn ? "row" : "rowid";
  return `${alias}.${row} IN (SELECT rowid FROM ${index} WHERE folded MATCH ${bind(phrase)})`;
}

const lettersOf =
  (
    collection: Collection,
    alias: string,
    indexed?: () => void,
  ): NonNullable<TestWriter["letters"]> =>
  (name, text, starts, bind) => {
    const word = foldText(text);
    const field = collection.fields.get(name)?.field;
    const narrow =
      indexed && field && field.kind !== "slug" && !defaultMatches(field, word)
        ? candidates(collection, alias, word, bind)
        : undefined;
    if (narrow) indexed?.();
    const value = valueOf(collection, name, alias, true);
    return `(${narrow ?? "1"} AND instr(${value}, ${bind(word)}) ${starts ? "= 1" : "> 0"})`;
  };
