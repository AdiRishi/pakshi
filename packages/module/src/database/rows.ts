import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/**
 * Checks rows that somebody has read already, such as those of `readPage`. A row that doesn't fit is
 * a mistake of ours. Make it once and not in a function, because it prepares the check.
 */
export const checkRows = <Row>(row: Schema.Codec<Row, unknown>) => {
  const check = Schema.decodeUnknownEffect(Schema.Array(row));
  return (found: readonly object[]) => Effect.orDie(check(found));
};

/** Reads rows and checks each of them, as in `const readSeats = rowsOf(Seat)`. Make it once, too. */
export const rowsOf = <Row>(row: Schema.Codec<Row, unknown>) => {
  const check = checkRows(row);
  return (statement: Statement<object>) => Effect.flatMap(statement, check);
};

/** Selected columns that go straight into a personal copy, without binary data or nested JSON. */
export const readCopyRows = rowsOf(
  Schema.Record(Schema.String, Schema.NullOr(Schema.Union([Schema.String, Schema.Finite]))),
);

/** Whether a column has one of these values. It is one bound value, however many there are. */
export const isOneOf = (sql: SqlClient, column: string, values: readonly (string | number)[]) =>
  sql`${sql(column)} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
