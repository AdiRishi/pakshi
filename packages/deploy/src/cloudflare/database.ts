import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call } from "./client.ts";
import { CloudflareError, NoHistory } from "./errors.ts";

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

export const readDatabaseSize = Effect.fn("readDatabaseSize")(function* (database: string) {
  const { id } = yield* Account;
  const { file_size } = yield* call({
    doing: "say how large the site's database is",
    permission: "D1: Edit",
    method: "GET",
    path: `/accounts/${id}/d1/database/${database}`,
    answer: Schema.Struct({ file_size: Schema.Int }),
  });
  return file_size;
});

const Export = Schema.Union([
  Schema.Struct({ status: Schema.Literal("active"), at_bookmark: Schema.String }),
  Schema.Struct({
    status: Schema.Literal("complete"),
    result: Schema.Struct({ signed_url: Schema.String }),
  }),
  Schema.Struct({ error: Schema.String }),
]);

/**
 * Makes Cloudflare write the whole database as SQL, and returns the address where that can be
 * downloaded for an hour. D1 refuses every other query until it is written.
 */
export const exportDatabase = Effect.fn("exportDatabase")(function* (database: string) {
  const { id } = yield* Account;
  const doing = "export the site's database";
  // Cloudflare itself waits about a second before it answers.
  const ask = (progress: { readonly current_bookmark?: string }) =>
    call({
      doing,
      permission: "D1: Edit",
      method: "POST",
      path: `/accounts/${id}/d1/database/${database}/export`,
      body: { output_format: "polling", ...progress },
      answer: Export,
    });
  let answer = yield* ask({});
  while ("at_bookmark" in answer) answer = yield* ask({ current_bookmark: answer.at_bookmark });
  if ("error" in answer)
    return yield* new CloudflareError({ doing, status: 200, codes: [], detail: answer.error });
  return answer.result.signed_url;
});

const askForBookmark = Effect.fnUntraced(function* (database: string, at: Date | null) {
  const { id } = yield* Account;
  const { bookmark } = yield* call({
    doing: "find an earlier state of the database",
    permission: "D1: Edit",
    method: "GET",
    path: `/accounts/${id}/d1/database/${database}/time_travel/bookmark`,
    query: { ...(at && { timestamp: at.toISOString() }) },
    answer: Schema.Struct({ bookmark: Schema.String }),
  });
  return bookmark;
});

/** The name of the state that the database has now. */
export const currentBookmark = (database: string) => askForBookmark(database, null);

/** The name of the database's state at a time, or at the last moment before it that D1 kept. */
export const findBookmark = Effect.fn("findBookmark")((database: string, at: Date) =>
  askForBookmark(database, at).pipe(
    Effect.catchIf(
      // D1 says "too old" as a 400, and has an "internal error" for a time before its history starts.
      (error) => error._tag === "CloudflareError" && [400, 500].includes(error.status),
      () => Effect.fail(new NoHistory({ at })),
    ),
  ),
);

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
