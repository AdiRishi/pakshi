import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

/**
 * Reads rows and checks each of them, as in `const readSeats = rowsOf(Seat)`. A row that doesn't fit
 * is a mistake of ours. Make it once and not in a function, because it prepares the check.
 */
export const rowsOf = <Row>(row: Schema.Codec<Row, unknown>) => {
  const check = Schema.decodeUnknownEffect(Schema.Array(row));
  return (statement: Statement<object>) =>
    Effect.flatMap(statement, (found) => Effect.orDie(check(found)));
};

/** Whether a column has one of these values. It is one bound value, however many there are. */
export const isOneOf = (sql: SqlClient, column: string, values: readonly string[]) =>
  sql`${sql(column)} IN (SELECT value FROM json_each(${JSON.stringify(values)}))`;
