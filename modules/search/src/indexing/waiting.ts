import type { EntryNames } from "@repo/data";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

export interface Waiting {
  readonly number: number;
  readonly collection: string;
  readonly id: string;
}

/** Puts entries on the list of those that the index may have wrong. */
export const putOnList = (sql: SqlClient, entries: EntryNames): Statement<object> =>
  sql`INSERT OR REPLACE INTO pakshi_search_waiting (collection, entry) ${entries}`;

/** Names that are here and not in the site's database. One value of a statement can have 8 MB. */
export const selectNames = (
  sql: SqlClient,
  names: readonly { readonly collection: string; readonly id: string }[],
): EntryNames =>
  sql`SELECT value ->> 'collection' AS collection, value ->> 'id' AS id
    FROM json_each(${JSON.stringify(names)})`;
