import type { Json } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { Accounts } from "../accounts.ts";
import type { Row } from "../contract/index.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { textOf } from "../values/scalars.ts";
import { present } from "./present.ts";
import { columnsOf, type SavedRow, visible } from "./rows.ts";
import { chooseLanguage } from "./scope.ts";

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
  asked: string | null,
) {
  if (!names.length || !rows.length) return rows;
  const { sql, batch } = yield* Database;
  const language = yield* chooseLanguage(asked);
  const known = [...collection.fields.values()].flatMap(({ name, field }) => {
    const included = includedName(name, field);
    const target = field.kind === "reference" ? collections.get(field.to) : undefined;
    return included && target ? [{ name, included, target, many: holdsMany(field) }] : [];
  });
  const withAccount = collection.definition.owned === true && names.includes("account");
  const wanted = known.filter(({ included }) => names.includes(included));
  const unknown = names.find(
    (name) =>
      !(name === "account" && withAccount) && !wanted.some(({ included }) => included === name),
  );
  if (unknown !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `${collection.name} has no reference that include could add as "${unknown}". It has ${known.map(({ included }) => included).join(", ") || "none"}.`,
      collection: collection.name,
    });

  const found = yield* batch(
    wanted.map(({ name, target }) => {
      const ids = JSON.stringify([...new Set(rows.flatMap((row) => listOf(row[name])))]);
      const text = `SELECT ${columnsOf(target, "e", false)} FROM ${identifier(target.table)} e
        WHERE e.id IN (SELECT value FROM json_each(?)) AND ${visible(target, "e")}
        ${isContent(target.definition) ? "AND e.language = ?" : ""}`;
      return sql.unsafe<SavedRow>(text, isContent(target.definition) ? [ids, language] : [ids]);
    }),
  );
  const added = yield* Effect.forEach(wanted, ({ name, included, target, many }, index) =>
    Effect.map(present(target, found[index] ?? [], { withPrivate: false, whole: false }), (all) => {
      const byId = new Map(all.map((row) => [row.id, row]));
      return (row: Row): readonly [string, Json] => {
        const there = listOf(row[name]).flatMap((id) => byId.get(id) ?? []);
        return [included, many ? there : (there[0] ?? null)];
      };
    }),
  );
  if (withAccount) {
    const ids = [...new Set(rows.flatMap((row) => listOf(row.accountId)))];
    const accounts = yield* (yield* Accounts).describe(ids);
    added.push((row) => ["account", accounts.get(textOf(row.accountId)) ?? null]);
  }
  return rows.map((row): Row => ({
    ...row,
    ...Object.fromEntries(added.map((describe) => describe(row))),
  }));
});
