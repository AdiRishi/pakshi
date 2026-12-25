import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { askDatabase, readAs } from "../cloudflare/database.ts";
import type { CloudflareFailure } from "../cloudflare/errors.ts";
import { Progress } from "../progress.ts";
import { BackupFailed } from "./errors.ts";
import type { BackupRules } from "./rules.ts";
import {
  deleteRows,
  insertRows,
  logChanges,
  otherStatements,
  quoted,
  readSchemaSql,
  readTables,
  type SchemaItem,
  selectChanged,
  selectPage,
  type Table,
  tableStatements,
} from "./tables.ts";

const readItems = readAs(Schema.Tuple([Schema.String, Schema.String, Schema.String]));
const readNames = readAs(Schema.Tuple([Schema.String, Schema.String]));
const readChanges = readAs(Schema.Tuple([Schema.String, Schema.fromJsonString(Schema.Json)]));
const readTime = readAs(Schema.Tuple([Schema.Int, Schema.Literals([0, 1])]));
const readSeq = readAs(Schema.Tuple([Schema.Int]));

/** The triggers stop by themselves, in case nobody can remove them. */
const longestCopySeconds = 6 * 3600;
/** How many changes are read at once. */
const manyChanges = 5000;
const everything = Number.MAX_SAFE_INTEGER;
/** Cloudflare refuses an answer of more than 50 MB, and a row can have 2 MB. */
const goodPageBytes = 4_000_000;
const mostRows = 20_000;
const reportEvery = 20_000_000;

/** Removes what a backup left in the live database, also one that was stopped. */
const removeLogs = Effect.fnUntraced(function* (database: string) {
  const [rows] = yield* askDatabase(database, [
    {
      sql: `SELECT type, name FROM sqlite_schema WHERE type IN ('table', 'trigger')
        AND name LIKE 'pakshi\\_backup\\_%' ESCAPE '\\' ORDER BY type DESC`,
    },
  ]);
  const found = yield* readNames(rows);
  if (found.length)
    yield* askDatabase(
      database,
      found.map(([type, name]) => ({
        sql: `DROP ${type === "table" ? "TABLE" : "TRIGGER"} IF EXISTS ${quoted(name)}`,
      })),
    );
});

/** Copies the rows of one table while others go on writing. */
const copyTable = Effect.fnUntraced(function* (
  database: string,
  local: DatabaseSync,
  table: Table,
  count: (bytes: number) => Effect.Effect<void>,
) {
  const insert = local.prepare(insertRows(table, "REPLACE"));
  const keyAt = table.key.map((column) => table.columns.indexOf(column));
  let after: readonly Schema.Json[] = [];
  let limit = 1000;
  for (;;) {
    const answer: readonly (readonly (readonly Schema.Json[])[])[] | null = yield* askDatabase(
      database,
      [
        {
          sql: selectPage(table, after.length ? "after" : "start"),
          params: [...after, limit],
        },
      ],
    ).pipe(
      // The rows can be much larger than those before them.
      Effect.catchIf(
        (error: CloudflareFailure) => limit > 1 && error._tag === "CloudflareError",
        () => Effect.succeed(null),
      ),
    );
    if (answer === null) {
      limit = Math.ceil(limit / 10);
      continue;
    }
    const [rows = []] = answer;
    const text = JSON.stringify(rows);
    insert.run(text);
    yield* count(text.length);
    const last = rows.at(-1);
    if (!last || rows.length < limit) return;
    after = keyAt.map((index) => last[index] ?? null);
    limit = Math.min(mostRows, Math.ceil((limit * goodPageBytes) / Math.max(text.length, 1)));
  }
});

const statementsAt = (statements: readonly string[], moment: number) =>
  statements.map((statement) => statement.replaceAll("$moment", String(moment)));

/**
 * Copies a live database into a SQLite file, as it was at one moment. D1's own export makes every
 * other query fail while it runs, for about a minute for each gigabyte. So this copies page by page
 * while triggers note which rows change, and then reads those once more in one transaction. The copy
 * is the state at that transaction.
 */
export const copyDatabase = Effect.fn("copyDatabase")(function* (
  database: string,
  path: string,
  rules: BackupRules,
) {
  const report = yield* Progress;
  const [found = []] = yield* askDatabase(database, [{ sql: readSchemaSql }]);
  const schema = (yield* readItems(found)).map(([type, name, sql]): SchemaItem => ({
    type,
    name,
    sql,
  }));
  const local = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const opened = new DatabaseSync(path, { enableForeignKeyConstraints: false });
      opened.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA secure_delete = ON");
      return opened;
    }),
    (opened) => Effect.sync(() => opened.close()),
  );
  local.exec("BEGIN");
  for (const statement of tableStatements(schema)) local.exec(statement);
  const tables = readTables(local, rules.without);

  yield* removeLogs(database);
  const log = `pakshi_backup_${randomBytes(4).toString("hex")}`;
  const until = Math.floor((yield* Clock.currentTimeMillis) / 1000) + longestCopySeconds;

  /** Brings the copy up to date with the changes until one, and says when that was. */
  const catchUp = Effect.fnUntraced(function* (seq: number) {
    const [changes, schemaNow, now, ...changed] = yield* askDatabase(database, [
      {
        sql: `SELECT DISTINCT table_name, key FROM ${log} WHERE seq <= ?`,
        params: [seq],
      },
      { sql: readSchemaSql },
      { sql: `SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER), unixepoch() < ${until}` },
      ...tables.map((table) => ({ sql: selectChanged(table, log), params: [table.name, seq] })),
    ]);
    if (JSON.stringify(schemaNow) !== JSON.stringify(found))
      return yield* new BackupFailed({ detail: "A deployment changed the database meanwhile." });
    const [time] = yield* readTime(now);
    if (!time?.[1]) return yield* new BackupFailed({ detail: "It took longer than six hours." });
    const keys = Map.groupBy(yield* readChanges(changes), ([name]) => name);
    for (const table of tables)
      local
        .prepare(deleteRows(table))
        .run(JSON.stringify((keys.get(table.name) ?? []).map(([, key]) => key)));
    for (const [index, table] of tables.entries())
      local.prepare(insertRows(table, "REPLACE")).run(JSON.stringify(changed[index] ?? []));
    return time[0];
  });

  let copied = 0;
  const count = (bytes: number) => {
    const before = Math.floor(copied / reportEvery);
    copied += bytes;
    const reached = Math.floor(copied / reportEvery);
    return reached > before
      ? report(`Copying the records, ${(reached * reportEvery) / 1_000_000} MB so far`)
      : Effect.void;
  };

  const copy = Effect.gen(function* () {
    yield* report("Copying the records");
    yield* Effect.forEach(tables, (table) => copyTable(database, local, table, count), {
      concurrency: 6,
      discard: true,
    });
    for (;;) {
      const [rows] = yield* askDatabase(database, [
        { sql: `SELECT seq FROM ${log} ORDER BY seq LIMIT 1 OFFSET ${manyChanges}` },
      ]);
      const seq = (yield* readSeq(rows))[0]?.[0];
      if (seq === undefined) return yield* catchUp(everything);
      yield* catchUp(seq);
      yield* askDatabase(database, [{ sql: `DELETE FROM ${log} WHERE seq <= ?`, params: [seq] }]);
    }
  });

  yield* askDatabase(
    database,
    [
      `CREATE TABLE ${log} (seq INTEGER PRIMARY KEY, table_name TEXT NOT NULL, key TEXT NOT NULL)`,
      ...tables.flatMap((table) => logChanges(table, log, until)),
    ].map((sql) => ({ sql })),
  );
  const moment = yield* copy.pipe(Effect.ensuring(Effect.ignore(removeLogs(database))));

  for (const statement of [
    ...otherStatements(schema, "index"),
    ...statementsAt([...rules.afterwards, ...rules.withoutKey], moment),
    ...otherStatements(schema, "trigger"),
  ])
    local.exec(statement);
  if (local.prepare("PRAGMA foreign_key_check").get())
    return yield* new BackupFailed({ detail: "Some rows point at others that aren't there." });
  local.exec("COMMIT");
  return moment;
});
