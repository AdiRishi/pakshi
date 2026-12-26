import { rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";
import * as String from "effect/String";

interface Columns {
  readonly [name: string]: string | number | null;
}
type RowSchema<Row> = Schema.Codec<Row, Columns> & { readonly fields: object };

interface Options<Row> {
  /** Every change counts up `version`. */
  readonly counts?: boolean;
  /** What lists are ordered by, in SQL and in a row. */
  readonly when?: Statement<object>;
  readonly timeOf?: (row: Row) => number;
}

const inColumns = (values: Columns) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [String.camelToSnake(name), value]),
  );

/** Reads and writes the rows of one table, whose columns have the names of the schema. */
export const tableOf = <Row extends { readonly id: string; readonly createdAt: number }>(
  sql: SqlClient,
  name: string,
  row: RowSchema<Row>,
  some: Schema.Codec<Partial<Row>, Columns>,
  {
    counts = false,
    when = sql`created_at`,
    timeOf = ({ createdAt }) => createdAt,
  }: Options<Row> = {},
) => {
  const table = sql(name);
  const columns = sql.literal(
    Object.keys(row.fields)
      .map((field) => `${String.camelToSnake(field)} AS "${field}"`)
      .join(", "),
  );
  const read = rowsOf(row);
  const encode = Schema.encodeSync(row);
  const encodeSome = Schema.encodeSync(some);

  /** The oldest first, or in another `order`. */
  const find = (where: Statement<object>, order = sql<object>`created_at, rowid`) =>
    read(sql`SELECT ${columns} FROM ${table} WHERE ${where} ORDER BY ${order}`);
  const updateAll = (where: Statement<object>, changes: Partial<Row>) =>
    sql`UPDATE ${table} SET ${sql.update(inColumns(encodeSome(changes)))}
      ${sql.literal(counts ? ", version = version + 1" : "")} WHERE ${where}`;
  return {
    find,
    one: (id: string | null) =>
      id === null
        ? Effect.succeed(null)
        : Effect.map(find(sql`id = ${id}`), ([found]) => found ?? null),
    /** A page of a list, the latest first. The cursor names the last row of the page before. */
    page: Effect.fnUntraced(function* (
      where: Statement<object>,
      size: number,
      cursor: string | null = null,
    ) {
      const [time, id] = cursor?.split(" ") ?? [];
      // The first half says the same as a part of the second, and lets SQLite use the index.
      const after = sql`${when} <= ${Number(time)} AND (${when}, id) < (${Number(time)}, ${id})`;
      const rows = yield* read(sql`SELECT ${columns} FROM ${table} WHERE ${where}
        AND ${cursor === null ? sql`1` : after}
        ORDER BY ${when} DESC, id DESC LIMIT ${size + 1}`);
      const items = rows.slice(0, size);
      const last = items.at(-1);
      const hasMore = last !== undefined && rows.length > size;
      return { items, nextCursor: hasMore ? `${timeOf(last)} ${last.id}` : null };
    }),
    insert: (one: Row) => sql`INSERT INTO ${table} ${sql.insert(inColumns(encode(one)))}`,
    update: (id: string, changes: Partial<Row>) => updateAll(sql`id = ${id}`, changes),
    /** Changes all that this finds. */
    updateAll,
  };
};
