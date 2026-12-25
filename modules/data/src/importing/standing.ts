import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import type { EntryName } from "../publishing/draft.ts";
import { findCollection } from "../schema/collections.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

/** The entries of a collection that somebody could have changed since an import made them. */
function standingOf({ table, definition }: Collection) {
  if (!isContent(definition))
    return {
      there: `${identifier(table)} e ON e.id = i.entry`,
      isPlanned: "0",
      isPublished: "1",
      wasPublished: "1",
    };
  return {
    there: "pakshi_entries e ON e.collection = i.collection AND e.id = i.entry",
    isPlanned: "e.publish_at IS NOT NULL",
    isPublished: `EXISTS (SELECT 1 FROM ${identifier(table)} l WHERE l.id = i.entry)`,
    wasPublished: `EXISTS (SELECT 1 FROM pakshi_versions v
      WHERE v.collection = i.collection AND v.entry = i.entry)`,
  };
}

/**
 * The entries that imports have made, or the one with this ID, and whether they are still as an
 * import left them. The only entry of a single is there as well if staff wrote it.
 */
export const listImported = Effect.fnUntraced(function* (
  collection: Collection,
  only: string | null = null,
) {
  const { sql } = yield* Database;
  const { name, definition } = collection;
  const { there, isPlanned, isPublished, wasPublished } = standingOf(collection);
  const rows = yield* sql.unsafe<{
    readonly id: string;
    readonly source: string;
    readonly is_same: number;
    readonly is_published: number;
    readonly was_published: number;
  }>(
    // Only somebody who saves it changes `updated_at`.
    `SELECT i.entry AS id, i.source,
      e.updated_at IS i.saved_at AND e.deleted_at IS NULL AND NOT ${isPlanned} AS is_same,
      ${isPublished} AS is_published, ${wasPublished} AS was_published
    FROM (SELECT collection, entry, source, saved_at FROM pakshi_imported
      ${definition.made === "single" ? "UNION ALL SELECT collection, id, '', NULL FROM pakshi_entries WHERE collection = ?1 AND id NOT IN (SELECT entry FROM pakshi_imported WHERE collection = ?1)" : ""}) i
    LEFT JOIN ${there}
    WHERE i.collection = ?1 AND (?2 IS NULL OR i.entry = ?2)`,
    [name, only],
  );
  return rows.map(({ id, source, is_same, is_published, was_published }) => ({
    id,
    source,
    isPublished: is_published === 1,
    isStaffs: is_same === 0 || (was_published === 1 && is_published === 0),
  }));
});

/** Refuses an entry that is no longer as an import left it. A new one is `undefined`. */
export const findImported = Effect.fnUntraced(function* ({ collection: name, id }: EntryName) {
  const [found] = yield* listImported(yield* findCollection(name), id);
  if (!found?.isStaffs) return found;
  return yield* new Refusal({
    code: "condition",
    message: "Somebody has changed this since it was imported, so it stays as it is.",
    collection: name,
  });
});
