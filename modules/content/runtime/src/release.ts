import type { Database } from "@pakshi/runtime";
import {
  changesMeaning,
  collectionDisappeared,
  disappeared,
  prepareSchema,
  refuse,
  refusesStored,
  sameStorage,
} from "@repo/collections";
import { validateValues, type Fields, type Value } from "@repo/fields";
import { count, eq, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";

import {
  entries,
  layout,
  openStored,
  storedFields,
  translations,
  type LiveTables,
} from "./tables.js";
import { storedNames } from "./values.js";

/** Reads the values that drafts hold for one field, in every language. */
const draftedValues = Effect.fnUntraced(function* (
  { db, run }: Database["Service"],
  collection: string,
  key: string,
  localized: boolean,
) {
  const path = `$."${key}"`;
  const stored = localized ? translations.data : entries.shared;
  // The arrow keeps JSON as text. Without it SQLite would turn `true` into 1.
  const value = sql<string>`${stored} -> ${path}`;
  const rows = localized
    ? yield* run(
        db
          .select({ value })
          .from(translations)
          .innerJoin(entries, eq(entries.id, translations.entry))
          .where(sql`${entries.collection} = ${collection} AND ${stored} ->> ${path} IS NOT NULL`),
      )
    : yield* run(
        db
          .select({ value })
          .from(entries)
          .where(sql`${entries.collection} = ${collection} AND ${stored} ->> ${path} IS NOT NULL`),
      );
  return rows.map((row): Value => JSON.parse(row.value));
});

/**
 * Checks what drafts hold, which is JSON and not covered by the tables. The rest of the
 * release is then checked against what is live, as for any other collection.
 */
export const prepareContent = Effect.fnUntraced(function* (
  database: Database["Service"],
  collections: Readonly<Record<string, { readonly fields: Fields }>>,
  tables: LiveTables,
  hides: boolean,
) {
  const { db, run } = database;
  const known = Map.groupBy(yield* run(db.select().from(storedFields)), (row) => row.collection);
  for (const [collection, rows] of known) {
    const fields = Object.hasOwn(collections, collection)
      ? collections[collection]?.fields
      : undefined;
    if (!fields) {
      if (hides) continue;
      const [row] = yield* run(
        db.select({ total: count() }).from(entries).where(eq(entries.collection, collection)),
      );
      if (row?.total) return yield* refuse(collectionDisappeared(collection, row.total));
      continue;
    }
    const next = new Map(
      Object.entries(fields).flatMap(([name, field]) =>
        storedNames({ [name]: field }).map((key) => [key, { name, field }] as const),
      ),
    );
    for (const [key, before] of Object.entries(openStored(collection, rows)?.fields ?? {})) {
      const after = next.get(key);
      const localized = before.localized === true;
      const path = `${collection}.${after?.name ?? key}`;
      const moved = after && (after.field.localized === true) !== localized;
      if (after ? !moved && !changesMeaning(before, after.field) : hides) continue;
      if (after && !sameStorage(before, after.field)) continue;
      const values = yield* draftedValues(database, collection, key, localized);
      if (!values.length) continue;
      if (!after) return yield* refuse(disappeared(collection, key, values.length));
      if (moved)
        return yield* refuse(
          `${path} cannot ${localized ? "stop" : "start"} having translations. Drafts with a value: ${values.length}. Add a new field with its own key, copy the values to it, then remove this one.`,
        );
      const refused = values.filter(
        (value) => Object.keys(validateValues({ value: after.field }, { value }, false)).length,
      );
      if (refused.length) return yield* refuse(refusesStored(path, refused.length));
    }
  }
  return yield* prepareSchema(database, tables, layout, hides);
});
