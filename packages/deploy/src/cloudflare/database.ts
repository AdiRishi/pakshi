import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call } from "./client.ts";

export interface DatabaseStatement {
  readonly sql: string;
  readonly params?: readonly Schema.Json[];
}

const Results = Schema.Array(
  Schema.Struct({
    results: Schema.Struct({ rows: Schema.Array(Schema.Array(Schema.Json)) }),
  }),
);

/** Runs all statements as one transaction, and gives the rows of each. */
export const askDatabase = Effect.fn("askDatabase")(function* (
  database: string,
  statements: readonly DatabaseStatement[],
) {
  const { id } = yield* Account;
  const answers = yield* call({
    doing: "use the site's database",
    permission: "D1: Edit",
    method: "POST",
    path: `/accounts/${id}/d1/database/${database}/raw`,
    body: { batch: statements.map(({ sql, params = [] }) => ({ sql, params: [...params] })) },
    answer: Results,
  });
  return answers.map(({ results }) => results.rows);
});

/** Reads rows whose columns are known. Anything else is a mistake of ours. */
export const readAs = <Row>(row: Schema.Codec<Row, unknown>) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(row));
  return (rows: readonly (readonly Schema.Json[])[] = []) => Effect.orDie(decode(rows));
};

/** The name of the database's state at a time, or at the last moment before it that D1 kept. */
export const findBookmark = Effect.fn("findBookmark")(function* (database: string, at: Date) {
  const { id } = yield* Account;
  const { bookmark } = yield* call({
    doing: `find the database as it was at ${at.toISOString()}`,
    permission: "D1: Edit",
    method: "GET",
    path: `/accounts/${id}/d1/database/${database}/time_travel/bookmark`,
    query: { timestamp: at.toISOString() },
    answer: Schema.Struct({ bookmark: Schema.String }),
  });
  return bookmark;
});

/** Takes the whole database back, and returns the way to the state that it had until now. */
export const travelTo = Effect.fn("travelTo")(function* (database: string, bookmark: string) {
  const { id } = yield* Account;
  const { previous_bookmark } = yield* call({
    doing: "take the database back",
    permission: "D1: Edit",
    method: "POST",
    path: `/accounts/${id}/d1/database/${database}/time_travel/restore`,
    query: { bookmark },
    answer: Schema.Struct({ previous_bookmark: Schema.String }),
  });
  return previous_bookmark;
});
