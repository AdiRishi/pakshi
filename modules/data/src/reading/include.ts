import { Accounts } from "@repo/accounts";
import { isOfShop } from "@repo/definition";
import { includedName } from "@repo/definition/check";
import type { Json } from "@repo/definition/wire";
import { holdsMany, textOf } from "@repo/fields";
import { Database, Refusal, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { goods } from "../contract/goods.ts";
import type { Row } from "../contract/index.ts";
import type { SiteCollections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { withoutOwners } from "./approved.ts";
import { rightsTo } from "./opened.ts";
import { present } from "./present.ts";
import { columnsOf, readSaved, visible, type SavedRow } from "./rows.ts";
import { asksForThemselves, type InLanguage, readableTo, seenIn } from "./scope.ts";

const showAll = Effect.fnUntraced(function* (
  target: Collection,
  rows: readonly SavedRow[],
  { language, currencies }: InLanguage & { readonly currencies: readonly string[] },
) {
  const shown = { withPrivate: false, whole: false, currencies };
  const all = yield* present(target, rows, { ...shown, ...(yield* rightsTo(target, rows, shown)) });
  // The business writes things into a product that no page gets, and only the shop knows which.
  if (isOfShop(target.name) && all.length) {
    const answers = yield* tell(goods, "describes", {
      collection: target.name,
      rows: all,
      language,
    });
    return answers.find((one) => one !== null) ?? [];
  }
  return yield* withoutOwners(target, all);
});

const listOf = (value: Json | undefined): readonly string[] =>
  (Array.isArray(value) ? value : [value ?? null]).filter(Predicate.isString);

/**
 * Adds what references point at, such as `course` beside `courseId`, with one query for each. What isn't published, or was deleted, is `null`, and is left out of a list.
 */
export const include = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Collection,
  rows: readonly Row[],
  names: readonly string[],
  asked: InLanguage & { readonly currencies: readonly string[] },
) {
  if (!names.length || !rows.length) return rows;
  const { sql } = yield* Database;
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
  const wanted = yield* Effect.forEach(
    known.filter(({ included }) => names.includes(included)),
    (one) => Effect.map(seenIn(one.target, asked), (target) => ({ ...one, target })),
  );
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

  const reachable = yield* Effect.forEach(wanted, ({ target }) =>
    readableTo(target, "e", false, collection),
  );
  const found = yield* Effect.forEach(wanted, ({ name, target }, index) => {
    const { text: theirs, values } = reachable[index] ?? { text: "0", values: [] };
    const ids = JSON.stringify([...new Set(rows.flatMap((row) => listOf(row[name])))]);
    const text = `SELECT ${columnsOf(target, "e", false)} FROM ${target.source} e
        WHERE e.id IN (SELECT value FROM json_each(?)) AND ${visible(target, "e")}
        AND ${theirs}`;
    return readSaved(sql.unsafe(text, [ids, ...values]));
  });
  const added = yield* Effect.forEach(wanted, ({ name, included, target, many }, index) =>
    Effect.map(showAll(target, found[index] ?? [], asked), (all) => {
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
