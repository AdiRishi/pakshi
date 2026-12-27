import { rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";
import * as String from "effect/String";

interface Columns {
  readonly [name: string]: string | number | null;
}
type RowSchema<Row> = Schema.Codec<Row, Columns> & { readonly fields: Schema.Struct.Fields };

interface Options {
  /** Every change counts up `version`. */
  readonly counts?: boolean;
}

export const selectColumns = (fields: Schema.Struct.Fields) =>
  Object.keys(fields)
    .map((field) => `${String.camelToSnake(field)} AS "${field}"`)
    .join(", ");

const inColumns = (values: Columns) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [String.camelToSnake(name), value]),
  );

/** Reads and writes the rows of one table, whose columns have the names of the schema. */
export const tableOf = <Row extends { readonly id: string }>(
  sql: SqlClient,
  name: string,
  row: RowSchema<Row>,
  some: Schema.Codec<Partial<Row>, Columns>,
  { counts = false }: Options = {},
) => {
  const table = sql(name);
  const columns = sql.literal(selectColumns(row.fields));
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
    insert: (one: Row) => sql`INSERT INTO ${table} ${sql.insert(inColumns(encode(one)))}`,
    update: (id: string, changes: Partial<Row>) => updateAll(sql`id = ${id}`, changes),
    /** Changes all that this finds. */
    updateAll,
  };
};
