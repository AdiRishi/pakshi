import type { FieldDefinition, SiteDefinition } from "@repo/definition";
import { keyOf } from "@repo/fields";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { Collections, openCollections, type SiteCollections } from "./collections.ts";
import { contentsIn, type Objects } from "./contents.ts";
import { assignment, type Collection, isContent, storedValue, tablesOf } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

export const isEmail = (field: FieldDefinition | undefined) =>
  field?.kind === "text" && field.format === "email";

/**
 * A text that is an email address is saved and looked up in small letters. What was saved before
 * the field said so has to become that, or a lookup would no longer find it and `unique` would let
 * the same address in again.
 *
 * Only for records and forms, because content keeps what staff typed until they save again. SQLite
 * knows the capitals from A to Z and no others.
 */
const emailsIn = (collections: SiteCollections) =>
  [...collections.values()].flatMap((collection) =>
    isContent(collection.definition)
      ? []
      : [...collection.fields.values()].flatMap((stored) =>
          isEmail(stored.field) && stored.place !== "nowhere" ? [{ collection, stored }] : [],
        ),
  );

/** Selects those that stand inside a field: in lists, groups and page parts, however deep. */
const emailsWithin = (field: FieldDefinition, objects: Objects, key: string): readonly string[] =>
  contentsIn(field, objects, key).flatMap(({ fields, objects: { source, item, tests, depth } }) =>
    Object.entries(fields).flatMap(([name, own]) => {
      const inside = keyOf(name, own);
      return isEmail(own)
        ? [
            `SELECT lower(${item} ->> ${literal(`$."${inside}"`)}) AS address FROM ${source}
              WHERE ${allOf(tests)}`,
          ]
        : emailsWithin(own, { source, item, tests, depth }, inside);
    }),
  );

/** Selects each `address` that some records of a collection have. `ids` is SQL for a list of IDs. */
export function selectEmails({ table, fields }: Collection, ids: string) {
  const isWanted = `e.id IN ${ids}`;
  const source = `${identifier(table)} e`;
  const objects: Objects = { source, item: "e.more", tests: [isWanted], depth: 0 };
  const all = [...fields.values()].flatMap((stored) =>
    isEmail(stored.field)
      ? [`SELECT lower(${storedValue(stored, "e")}) AS address FROM ${source} WHERE ${isWanted}`]
      : emailsWithin(stored.field, objects, stored.key),
  );
  return all.join(" UNION ") || "SELECT NULL AS address WHERE 0";
}

const readTwice = rowsOf(Schema.Struct({ first: Schema.String, second: Schema.String }));

/**
 * Two records that would then have one address under a `unique` rule stop the release, with both,
 * because only a person can say which of them stays.
 */
export const refuseSharedEmails = Effect.fnUntraced(function* (collections: SiteCollections) {
  const { sql } = yield* Database;
  for (const { collection, stored } of emailsIn(collections)) {
    const { name, table, definition } = collection;
    const value = storedValue(stored, "e");
    for (const rule of definition.unique ?? []) {
      if (!rule.includes(stored.name)) continue;
      const beside = rule
        .filter((field) => field !== stored.name)
        .map((field) => valueOf(collection, field, "e"));
      const [twice] = yield* readTwice(
        sql.unsafe(
          `SELECT min(${value}) AS first, max(${value}) AS second FROM ${identifier(table)} e
          WHERE e.deleted_at IS NULL AND ${allOf([value, ...beside].map((one) => `${one} IS NOT NULL`))}
          GROUP BY ${[`lower(${value})`, ...beside].join(", ")} HAVING count(*) > 1 LIMIT 1`,
        ),
      );
      if (twice)
        return yield* new Refusal({
          code: "invalid",
          message: `${name}.${stored.name} is an email address, and Pakshi keeps those in small letters. "${twice.first}" and "${twice.second}" would then be one address in two records, which unique doesn't allow. Change or delete one of them first.`,
          collection: name,
          fields: [stored.name],
        });
    }
  }
});

/** Turns them into small letters in the moment in which a release begins to look for those. */
export const foldEmails = Effect.fnUntraced(function* (before: SiteDefinition | undefined) {
  const { sql } = yield* Database;
  const collections = yield* Effect.orDie(Collections.all);
  const previous = before && openCollections(before, () => "column");
  const folded = new Set(
    emailsIn(previous ?? new Map()).flatMap(({ collection, stored }) =>
      tablesOf([collection]).map(({ table }) => `${table} ${stored.key}`),
    ),
  );
  const statements = emailsIn(collections).flatMap(({ collection, stored }) =>
    tablesOf([collection]).flatMap(({ table }) => {
      if (folded.has(`${table} ${stored.key}`)) return [];
      const value = storedValue(stored, identifier(table));
      return sql.unsafe<object>(
        `UPDATE ${identifier(table)} SET ${assignment(stored, `lower(${value})`)}
          WHERE ${value} <> lower(${value})`,
      );
    }),
  );
  yield* Effect.orDie(Effect.all(statements, { discard: true }));
});
