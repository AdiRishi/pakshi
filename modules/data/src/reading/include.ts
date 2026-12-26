import { Accounts } from "@repo/accounts";
import { includedName } from "@repo/definition/check";
import type { Json } from "@repo/definition/wire";
import { holdsMany, textOf } from "@repo/fields";
import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { Row } from "../contract/index.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { rightsTo } from "./opened.ts";
import { present } from "./present.ts";
import { columnsOf, type SavedRow, visible } from "./rows.ts";
import { asksForThemselves, chooseLanguage, readableTo } from "./scope.ts";

const showAll = Effect.fnUntraced(function* (
  target: Collection,
  rows: readonly SavedRow[],
  currency: string | undefined,
) {
  const shown = { withPrivate: false, whole: false, currency };
  return yield* present(target, rows, { ...shown, ...(yield* rightsTo(target, rows, shown)) });
});

const listOf = (value: Json | undefined): readonly string[] =>
  (Array.isArray(value) ? value : [value ?? null]).filter(Predicate.isString);

/**
 * Adds what references point at, such as `course` beside `courseId`. All of them are one more trip
 * to the database. What isn't published, or was deleted, is `null`, and is left out of a list.
 */
export const include = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Collection,
  rows: readonly Row[],
  names: readonly string[],
  asked: { readonly language: string | null; readonly currency: string | undefined },
) {
  if (!names.length || !rows.length) return rows;
  const { sql, batch } = yield* Database;
  const language = yield* chooseLanguage(asked.language);
  const { currency } = asked;
  const known = [...collection.fields.values()].flatMap(({ name, field }) => {
    const included = includedName(name, field);
    const target = field.kind === "reference" ? collections.get(field.to) : undefined;
    return included && target ? [{ name, included, target, many: holdsMany(field) }] : [];
  });
  const people = [...collection.fields.values()].flatMap(({ name, field }) => {
    const included = includedName(name, field);
    return included && field.kind === "account" ? [{ name, included }] : [];
  });
  const withAccount = collection.definition.owned === true && names.includes("account");
  const wanted = known.filter(({ included }) => names.includes(included));
  const named = people.filter(({ included }) => names.includes(included));
  const unknown = names.find(
    (name) =>
      !(name === "account" && withAccount) &&
      ![...wanted, ...named].some(({ included }) => included === name),
  );
  if (unknown !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `${collection.name} has no reference that include could add as "${unknown}". It has ${
        [...known, ...people].map(({ included }) => included).join(", ") || "none"
      }.`,
      collection: collection.name,
    });

  const reachable = yield* Effect.forEach(wanted, ({ target }) => readableTo(target, "e"));
  const found = yield* batch(
    wanted.map(({ name, target }, index) => {
      const { text: theirs, values } = reachable[index] ?? { text: "0", values: [] };
      const ids = JSON.stringify([...new Set(rows.flatMap((row) => listOf(row[name])))]);
      const text = `SELECT ${columnsOf(target, "e", false)} FROM ${target.source} e
        WHERE e.id IN (SELECT value FROM json_each(?)) AND ${visible(target, "e")}
        AND ${theirs} ${isContent(target.definition) ? "AND e.language = ?" : ""}`;
      return sql.unsafe<SavedRow>(text, [
        ids,
        ...values,
        ...(isContent(target.definition) ? [language] : []),
      ]);
    }),
  );
  const added = yield* Effect.forEach(wanted, ({ name, included, target, many }, index) =>
    Effect.map(showAll(target, found[index] ?? [], currency), (all) => {
      const byId = new Map(all.map((row) => [row.id, row]));
      return (row: Row): readonly [string, Json] => {
        const there = listOf(row[name]).flatMap((id) => byId.get(id) ?? []);
        return [included, many ? there : (there[0] ?? null)];
      };
    }),
  );
  if (withAccount || named.length) {
    const fields = [...(withAccount ? ["accountId"] : []), ...named.map(({ name }) => name)];
    const ids = [...new Set(rows.flatMap((row) => fields.flatMap((name) => listOf(row[name]))))];
    const accounts = yield* (yield* Accounts).describe(ids);
    const isForThemselves = yield* asksForThemselves;
    // A visitor learns who somebody is, and nothing else about them.
    const describe = (id: Json | undefined): Json => {
      const person = accounts.get(textOf(id));
      if (!person) return null;
      return isForThemselves ? { id: person.id, name: person.name } : { ...person };
    };
    if (withAccount) added.push((row) => ["account", describe(row.accountId)]);
    for (const { name, included } of named) added.push((row) => [included, describe(row[name])]);
  }
  return rows.map((row): Row => ({
    ...row,
    ...Object.fromEntries(added.map((describe) => describe(row))),
  }));
});
