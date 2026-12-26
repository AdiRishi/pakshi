import type { RecordName } from "@repo/data/contract";
import type { SqlClient } from "effect/sql/SqlClient";

/** Whether two columns name one of these records. */
export const areAmong = (
  sql: SqlClient,
  [collection, id]: readonly [string, string],
  names: readonly RecordName[],
) => {
  const all = JSON.stringify(names.map((name) => [name.collection, name.id]));
  return sql<object>`(${sql(collection)}, ${sql(id)}) IN
    (SELECT value ->> 0, value ->> 1 FROM json_each(${all}))`;
};
