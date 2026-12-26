import { Database, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import type { SiteCollections } from "./collections.ts";
import { assignment, isContent, storedValue } from "./layout.ts";
import { identifier } from "./text.ts";

/**
 * A text that is an email address is saved and looked up in small letters. What was saved before
 * the field said so becomes that here, or a lookup would no longer find it and `unique` would let
 * the same address in again. Two records that then have one address under a `unique` rule stop the
 * release, with both, because only a person can say which of them stays.
 *
 * Only for records and forms. SQLite knows the capitals from A to Z and no others.
 */
export const foldEmails = Effect.fnUntraced(function* (collections: SiteCollections) {
  const { sql, batch } = yield* Database;
  const emails = [...collections.values()].flatMap((collection) =>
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
  for (const { collection, stored } of emails) {
    const { name, table, definition } = collection;
    const value = storedValue(stored, "e");
    for (const rule of definition.unique ?? []) {
      if (!rule.includes(stored.name)) continue;
      const beside = rule
        .filter((field) => field !== stored.name)
        .map((field) => `, ${valueOf(collection, field, "e")}`);
      const [twice] = yield* sql.unsafe<{ first: string; second: string }>(
        `SELECT min(${value}) AS first, max(${value}) AS second FROM ${identifier(table)} e
          WHERE e.deleted_at IS NULL AND ${value} IS NOT NULL
          GROUP BY lower(${value})${beside.join("")} HAVING count(*) > 1 LIMIT 1`,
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
  yield* batch(
    emails.map(({ collection: { table }, stored }) => {
      const value = storedValue(stored, identifier(table));
      return sql.unsafe<object>(
        `UPDATE ${identifier(table)} SET ${assignment(stored, `lower(${value})`)}
          WHERE ${value} <> lower(${value})`,
      );
    }),
  );
});
