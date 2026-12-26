import type { EntryName } from "@repo/data/contract";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/** An entry that the index may have wrong. */
export const Waiting = Schema.Struct({
  number: Schema.Int,
  collection: Schema.String,
  id: Schema.String,
});
export type Waiting = typeof Waiting.Type;

export const selectNames = (sql: SqlClient, entries: readonly EntryName[]): Statement<object> =>
  sql`SELECT value ->> 'collection' AS collection, value ->> 'id' AS id
    FROM json_each(${JSON.stringify(entries)})`;

/** Puts entries on the list of those that the index may have wrong, by their `collection` and `id`. */
export const putOnList = (sql: SqlClient, entries: Statement<object>): Statement<object> =>
  sql`INSERT INTO pakshi_search_waiting (collection, entry) SELECT * FROM (${entries}) WHERE true
    ON CONFLICT(collection,entry) DO UPDATE SET number=excluded.number`;
