import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { findContent, type EntryName } from "../publishing/draft.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";

/**
 * The entries that imports have made, or the one with this ID, and whether they are still as an
 * import left them.
 */
export const listImported = Effect.fnUntraced(function* (
  { name, table }: Collection,
  only: string | null = null,
) {
  const { sql } = yield* Database;
  const rows = yield* sql.unsafe<{
    readonly id: string;
    readonly source: string;
    readonly is_same: number;
    readonly is_published: number;
    readonly was_published: number;
  }>(
    // Only somebody who saves the draft changes `updated_at`.
    `SELECT i.entry AS id, i.source,
      e.updated_at IS i.saved_at AND e.deleted_at IS NULL AND e.publish_at IS NULL AS is_same,
      EXISTS (SELECT 1 FROM ${identifier(table)} l WHERE l.id = i.entry) AS is_published,
      EXISTS (SELECT 1 FROM pakshi_versions v
        WHERE v.collection = i.collection AND v.entry = i.entry) AS was_published
    FROM pakshi_imported i
    LEFT JOIN pakshi_entries e ON e.collection = i.collection AND e.id = i.entry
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
  const [found] = yield* listImported(yield* findContent(name), id);
  if (!found?.isStaffs) return found;
  return yield* new Refusal({
    code: "condition",
    message: "Staff have changed this entry since it was imported, so it stays as it is.",
    collection: name,
  });
});
