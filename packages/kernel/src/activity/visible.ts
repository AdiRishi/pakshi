import { Database, savedReading } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

/** The same rows feed pages, group representatives, counts and the names in the staff filter. */
export const visibleActivity = Effect.gen(function* () {
  const { sql } = yield* Database;
  const reading = yield* savedReading;
  const { history, scoped, lookup, isGranted, isGrantedForView, mayReadAll } = reading;
  if (!history)
    return {
      tables: sql`${reading.tables}, activity AS NOT MATERIALIZED (
      SELECT *, thing_name AS shown_name, changes AS shown_changes,
        (needs IS NULL OR ${mayReadAll(sql`needs`, isGranted)}) AS may_read
      FROM pakshi_activity)`,
    };

  const { inherited, omitChange } = history;
  const mayRead = mayReadAll(
    sql`a.needs`,
    sql`CASE a.kind WHEN 'view' THEN ${isGrantedForView} ELSE ${isGranted}
      OR (a.kind IS 'entry' AND a.collection IN ${scoped} AND n.value = a.collection || '.read') END`,
  );
  const tables = sql`${reading.tables},
    activity AS NOT MATERIALIZED (
      SELECT a.*,
        CASE WHEN kind = 'entry' AND collection IN (SELECT value FROM json_each(${JSON.stringify(inherited)}))
          THEN NULL ELSE thing_name END AS shown_name,
        (needs IS NULL OR ${mayRead}) AS may_read,
        (SELECT json_group_array(json(c.value)) FROM json_each(a.changes) c
          WHERE c.value ->> '$.entry.collection' IS NULL OR c.value ->> '$.entry.collection' NOT IN ${scoped}
          OR ${lookup("c.value ->> '$.entry.collection'", "c.value ->> '$.entry.id'", true)}) AS shown_changes
      FROM pakshi_activity a
      WHERE (kind IS NOT 'entry' OR collection NOT IN ${scoped} OR ${lookup("a.collection", "a.thing_id")})
      AND (from_collection IS NULL OR from_collection NOT IN ${scoped} OR ${lookup("a.from_collection", "a.from_id")}))`;
  return { tables, inherited, omitChange };
});
