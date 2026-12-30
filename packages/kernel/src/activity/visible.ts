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
  // A compound SELECT allows five terms and a statement binds at most 100 values.
  const args: string[] = [];
  const bind = (value: string) => {
    const index = args.length;
    args.push(value);
    return `(SELECT data ->> ${index} FROM parameters)`;
  };
  const sources = selections(call, bind).map(({ collection, text }, index) => ({
    name: bind(collection),
    table: `records${index}`,
    text,
  }));
  // CASE only looks up the record in the named collection. The same ID can exist in several.
  const lookup = (collection: string, id: string, live = false) => {
    if (!sources.length) return sql`0`;
    const branches = sources.map(
      ({ name, table }) =>
        `WHEN ${name} THEN EXISTS (SELECT 1 FROM ${table} r WHERE r.id = ${id}${live ? " AND r.deleted_at IS NULL" : ""})`,
    );
    return sql.literal(`CASE ${collection} ${branches.join(" ")} ELSE 0 END`);
  };
  const records = sources.map(({ table, text }) =>
    sql.literal(`${table} AS NOT MATERIALIZED (${text}),`),
  );
  const tables = sql`parameters AS (SELECT ${JSON.stringify(args)} AS data),
    scoped AS (SELECT value FROM json_each(${JSON.stringify(scoped)})),
    ${sql.join(" ", false)(records)}
    activity AS NOT MATERIALIZED (
      SELECT a.*,
        CASE WHEN kind = 'entry' AND collection IN (SELECT value FROM json_each(${JSON.stringify(inherited)}))
          THEN NULL ELSE thing_name END AS shown_name,
        (needs IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(needs)
          WHERE value NOT IN (SELECT value FROM json_each(${allowed}))
          AND NOT (a.kind IS 'entry' AND a.collection IN scoped AND value = a.collection || '.read'))) AS may_read,
        (SELECT json_group_array(json(c.value)) FROM json_each(a.changes) c
          WHERE c.value ->> '$.entry.collection' IS NULL OR c.value ->> '$.entry.collection' NOT IN scoped
          OR ${lookup("c.value ->> '$.entry.collection'", "c.value ->> '$.entry.id'", true)}) AS shown_changes
      FROM pakshi_activity a
      WHERE (kind IS NOT 'entry' OR collection NOT IN scoped OR ${lookup("a.collection", "a.thing_id")})
      AND (from_collection IS NULL OR from_collection NOT IN scoped OR ${lookup("a.from_collection", "a.from_id")}))`;
  return { tables, inherited, omitChange };
});
