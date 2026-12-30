import { ActivityRecords, Call, Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** The same rows feed pages, group representatives, counts and the names in the staff filter. */
export const visibleActivity = Effect.gen(function* () {
  const { sql } = yield* Database;
  const call = yield* Call;
  const { staff, release } = call;
  const scoped = Object.entries(release.definition.collections).flatMap(([name, definition]) =>
    definition.staffScope ? [name] : [],
  );
  const allowed = JSON.stringify(staff?.permissions ?? []);
  if (!scoped.length)
    return {
      tables: sql`activity AS NOT MATERIALIZED (
      SELECT *, thing_name AS shown_name, changes AS shown_changes,
        (needs IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(needs)
          WHERE value NOT IN (SELECT value FROM json_each(${allowed})))) AS may_read
      FROM pakshi_activity)`,
    };

  const { selections, inherited, omitChange } = yield* yield* ActivityRecords;
  const union = sql.join(" UNION ALL ", false, "SELECT NULL, NULL, NULL WHERE 0");
  const records = union(
    selections(call).map(
      ({ collection, text, values }) =>
        sql`SELECT ${collection}, id, deleted_at FROM (${sql.unsafe(text, values)})`,
    ),
  );
  const tables = sql`scoped AS (SELECT value FROM json_each(${JSON.stringify(scoped)})),
    readable (collection, id, deleted_at) AS NOT MATERIALIZED (${records}),
    activity AS NOT MATERIALIZED (
      SELECT a.*,
        CASE WHEN kind = 'entry' AND collection IN (SELECT value FROM json_each(${JSON.stringify(inherited)}))
          THEN NULL ELSE thing_name END AS shown_name,
        (needs IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(needs)
          WHERE value NOT IN (SELECT value FROM json_each(${allowed}))
          AND NOT (a.kind IS 'entry' AND a.collection IN scoped AND value = a.collection || '.read'))) AS may_read,
        (SELECT json_group_array(json(c.value)) FROM json_each(a.changes) c
          WHERE c.value ->> '$.entry.collection' IS NULL OR c.value ->> '$.entry.collection' NOT IN scoped
          OR EXISTS (SELECT 1 FROM readable r WHERE r.collection = c.value ->> '$.entry.collection'
            AND r.id = c.value ->> '$.entry.id' AND r.deleted_at IS NULL)) AS shown_changes
      FROM pakshi_activity a
      WHERE (kind IS NOT 'entry' OR collection NOT IN scoped OR EXISTS
        (SELECT 1 FROM readable r WHERE r.collection = a.collection AND r.id = a.thing_id))
      AND (from_collection IS NULL OR from_collection NOT IN scoped OR EXISTS
        (SELECT 1 FROM readable r WHERE r.collection = a.from_collection AND r.id = a.from_id)))`;
  return { tables, inherited, omitChange };
});
