import { permissionOn } from "@repo/definition";
import * as Effect from "effect/Effect";
import type { Fragment } from "effect/sql/Statement";

import { Call } from "../calls/call.ts";
import { mayDo, mayWork } from "../calls/rights.ts";
import { Database } from "../database/database.ts";
import { ActivityRecords } from "./records.ts";
import type { Named } from "./thing.ts";

/**
 * Decides in SQL what the member of staff may read of what was saved earlier, such as a line of the log
 * or a view. It follows their present permissions and assignments. `tables` belong in the WITH.
 */
export const savedReading = Effect.gen(function* () {
  const { sql } = yield* Database;
  const call = yield* Call;
  const { staff, release } = call;
  const { collections } = release.definition;
  const scopes = new Map(
    Object.entries(collections).flatMap(([name, { staffScope, fields }]) => {
      const field = staffScope === undefined ? undefined : fields[staffScope];
      return field?.kind === "reference" ? [[name, field.to] as const] : [];
    }),
  );
  const history = scopes.size ? yield* yield* ActivityRecords : undefined;
  // A compound SELECT allows five terms and a statement binds at most 100 values.
  const args: string[] = [];
  const bind = (value: string) => {
    const index = args.length;
    args.push(value);
    return `(SELECT data ->> ${index} FROM parameters)`;
  };
  const sources = (history?.selections(call, bind) ?? []).map(({ collection, text }, index) => ({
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
  const listed = (values: Iterable<string>) =>
    sql`(SELECT value FROM json_each(${JSON.stringify([...values])}))`;

  const permissions = staff?.permissions ?? [];
  const scopedReads = new Set([...scopes.keys()].map((name) => permissionOn(name, "read")));
  const readable = new Set(
    Object.keys(collections).filter((name) =>
      mayWork(staff, permissionOn(name, "read"), scopes.get(name)),
    ),
  );
  const scoped = listed(scopes.keys());
  return {
    tables: sql.join(
      ", ",
      false,
    )([
      sql`parameters AS (SELECT ${JSON.stringify(args)} AS data)`,
      ...sources.map(({ table, text }) => sql.literal(`${table} AS NOT MATERIALIZED (${text})`)),
    ]),
    history,
    scoped,
    lookup,
    /** Has a permission in `n.value`. */
    isGranted: sql`n.value IN ${listed(permissions)}`,
    /** The same for a view. Without a record, a permission to read a scoped collection proves nothing. */
    isGrantedForView: sql`n.value IN ${listed(permissions.filter((one) => !scopedReads.has(one)))}`,
    /** Whether they may read all that `names` holds, which is JSON of `Named`. */
    mayReadAll: (names: Fragment, isGranted: Fragment) => sql`NOT EXISTS (
      SELECT 1 FROM json_each(${names}) n WHERE NOT CASE n.type WHEN 'object'
        THEN n.value ->> '$.collection' IN ${listed(readable)}
          AND (n.value ->> '$.id' IS NULL OR n.value ->> '$.collection' NOT IN ${scoped}
            OR ${lookup("n.value ->> '$.collection'", "n.value ->> '$.id'")})
        ELSE ${isGranted} END)`,
    /** The same for a question that the list has just accepted, which checked each record in it. */
    mayAsk: (names: readonly Named[]) =>
      names.every((one) =>
        typeof one === "string" ? mayDo(staff, one) : readable.has(one.collection),
      ),
  };
});
