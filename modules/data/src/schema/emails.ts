import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { Collections, type SiteCollections } from "./collections.ts";
import { assignment, type Collection, isContent, storedValue } from "./layout.ts";
import { allOf, identifier } from "./text.ts";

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
          stored.field.kind === "text" &&
          stored.field.format === "email" &&
          stored.place !== "nowhere"
            ? [{ collection, stored }]
            : [],
        ),
  );

/** Selects each `address` that some records of a collection have. `ids` is SQL for a list of IDs. */
export const addressesOf = (collection: Collection, ids: string) =>
  emailsIn(new Map([[collection.name, collection]]))
    .map(({ stored }) => {
      const value = storedValue(stored, "e");
      return `SELECT lower(${value}) AS address FROM ${identifier(collection.table)} e
        WHERE e.id IN ${ids}`;
    })
    .join(" UNION ") || "SELECT NULL AS address WHERE 0";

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
      const [twice] = yield* sql.unsafe<{ first: string; second: string }>(
        `SELECT min(${value}) AS first, max(${value}) AS second FROM ${identifier(table)} e
          WHERE e.deleted_at IS NULL AND ${allOf([value, ...beside].map((one) => `${one} IS NOT NULL`))}
          GROUP BY ${[`lower(${value})`, ...beside].join(", ")} HAVING count(*) > 1 LIMIT 1`,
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
export const foldEmails = Effect.gen(function* () {
  const { sql } = yield* Database;
  const collections = yield* Effect.orDie((yield* Collections).all);
  return emailsIn(collections).map(({ collection: { table }, stored }) => {
    const value = storedValue(stored, identifier(table));
    return sql.unsafe<object>(
      `UPDATE ${identifier(table)} SET ${assignment(stored, `lower(${value})`)}
        WHERE ${value} <> lower(${value})`,
    );
  });
});
