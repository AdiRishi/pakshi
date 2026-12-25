import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/** How many rows a page for staff has. */
export const pageSize = 50;

/** What comes after the last row of the page before, in a list with the newest first. */
export function after(
  sql: SqlClient,
  cursor: string | null,
  { time, id }: { readonly time: string; readonly id: string },
): Statement<object> {
  if (cursor === null) return sql`1`;
  const [at = "", last = ""] = cursor.split(" ");
  return sql`(${sql.literal(time)}, ${sql.literal(id)}) < (${Number(at)}, ${last})`;
}

/** Cuts a page out of one row more than it has. */
export const pageOf = <Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => readonly [time: number | null, id: string],
  size = pageSize,
) => {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > size && last ? keyOf(last).join(" ") : null };
};
