import type { EntryNames } from "@repo/data";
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

/** Puts entries on the list of those that the index may have wrong. */
export const putOnList = (sql: SqlClient, entries: EntryNames): Statement<object> =>
  sql`INSERT OR REPLACE INTO pakshi_search_waiting (collection, entry) ${entries}`;
