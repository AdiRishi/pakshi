import { foldText, type FieldDefinition, type Where, isOptional } from "@repo/definition";
import {
  projectedReference,
  boundFilter,
  fallbackOf,
  foldedIn,
  identifier,
  searchPhrase,
  isComparable,
  keyOf,
  readTests,
  type Scalar,
} from "@repo/fields";
import { Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { accountFields, type AccountFields } from "../fields/kinds.ts";
import { recordSelection } from "./references.ts";

/** What every person has, in a column of its own. */
const columns = new Map<string, FieldDefinition>([
  ["id", { kind: "text" }],
  ["email", { kind: "text" }],
  ["name", { kind: "text", optional: true }],
  ["phone", { kind: "text", format: "phone", optional: true }],
  ["language", { kind: "text", optional: true }],
]);

/** What staff can also ask for, and the site has other words for. */
const forStaff = new Map<string, FieldDefinition>([
  ["hasAccount", { kind: "boolean" }],
  ["createdAt", { kind: "datetime" }],
]);
/** Better Auth keeps times as texts, which SQLite takes for larger than any number. */
const millisOf = (column: string) =>
  `CAST(round(unixepoch(${column}, 'subsec') * 1000) AS INTEGER)`;
export const createdAt = millisOf("created_at");
export const changedAt = millisOf("updated_at");
const sqlNames = new Map([
  ["hasAccount", "may_sign_in"],
  ["createdAt", createdAt],
]);

/** The value of a field as this release reads it: with the default for an older account. */
function valueOf(name: string, field: FieldDefinition, bind: (value: Scalar) => string) {
  const value = `(fields ->> ${bind(`$."${keyOf(name, field)}"`)})`;
  const fallback = isOptional(field) ? undefined : fallbackOf(field);
  if (fallback === undefined) return value;
  const isScalar = Predicate.isString(fallback) || Predicate.isNumber(fallback);
  return `coalesce(${value}, ${bind(isScalar ? fallback : JSON.stringify(fallback))})`;
}

/** The site's own fields that a list can be narrowed by. They all fit into a line of it. */
export const comparable = (fields: AccountFields): AccountFields =>
  Object.fromEntries(Object.entries(fields).filter(([, field]) => isComparable(field)));

/** Reads a `where` as a condition, and refuses what would match by accident. */
export const filterAccounts = Effect.fnUntraced(function* (where: Where, asks: "site" | "staff") {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const own = new Map(Object.entries(comparable(accountFields(definition))));
  const others = new Map([...columns, ...(asks === "staff" ? forStaff : [])]);
  const fieldOf = (name: string) => others.get(name) ?? own.get(name);
  const names = [...own.keys(), ...others.keys()];
  const tests = yield* Effect.fromResult(
    readTests({ name: "accounts", language: definition.languages[0], names, fieldOf }, where),
  );
  const targets = new Map<string, Effect.Success<ReturnType<typeof recordSelection>>>();
  for (const name of Object.keys(where)) {
    const field = own.get(name);
    if (field?.kind === "reference") targets.set(name, yield* recordSelection(field.to));
  }
  const { text, values } = boundFilter(
    tests,
    (name, bind) => {
      const field = own.get(name);
      if (!field) return sqlNames.get(name) ?? name;
      const value = valueOf(name, field, bind);
      const selection = targets.get(name);
      return selection ? projectedReference(field, value, selection, bind) : value;
    },
    (name, text, starts, bind) => {
      const word = foldText(text);
      const field = own.get(name);
      const fallback = field && !isOptional(field) ? fallbackOf(field) : undefined;
      const other = typeof fallback === "string" ? foldText(fallback) : undefined;
      const phrase = searchPhrase(word);
      const narrow =
        phrase && !other?.includes(word)
          ? `rowid IN (SELECT rowid FROM ${identifier(foldedIn("accounts"))} WHERE folded MATCH ${bind(phrase)})`
          : "1";
      const value = `folded ->> ${bind(`$."${field ? keyOf(name, field) : name}"`)}`;
      const read = other === undefined ? value : `coalesce(${value},${bind(other)})`;
      return `(${narrow} AND instr(${read},${bind(word)}) ${starts ? "= 1" : "> 0"})`;
    },
  );
  return sql.unsafe<object>(text, values);
});
