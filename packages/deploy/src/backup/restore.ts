import { DatabaseSync } from "node:sqlite";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { askDatabase, type DatabaseStatement } from "../cloudflare/database.ts";
import { deploySite } from "../deploy.ts";
import { type Deployment, planDeployment } from "../plan.ts";
import { Progress } from "../progress.ts";
import type { RuntimeClient } from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { RestoreRefused } from "./errors.ts";
import { type Backup, type BackupFolder, openFolder, readBackup } from "./folder.ts";
import {
  insertRows,
  otherStatements,
  quoted,
  readSchema,
  readSchemaSql,
  readTables,
  type SchemaItem,
  type Table,
  tableStatements,
} from "./tables.ts";

/** D1 takes 2 MB in one value. One request carries as much. */
const largestText = 1_900_000;

/** How much of a restore has reached the live database. It is there only while one runs. */
const progressTable = "pakshi_restoring";

/**
 * How far the live database is with this backup: the number of the last step, or "whole". Refuses a
 * database that has anything else in it.
 */
const readProgress = Effect.fnUntraced(function* (database: string, { id }: Backup) {
  const [found = []] = yield* askDatabase(database, [{ sql: readSchemaSql }]);
  const tables = found.flatMap(([type, name]) => (type === "table" ? [name] : []));
  // The command itself makes this one, to prove who it is.
  if (tables.every((name) => name === "pakshi_deployers")) return null;
  if (tables.includes(progressTable)) {
    const [[row] = []] = yield* askDatabase(database, [
      { sql: `SELECT id, step FROM ${progressTable}` },
    ]);
    if (row?.[0] === id) return Number(row[1]);
    return yield* new RestoreRefused({
      reason:
        "A restore of another backup into this site didn't finish. Run that one again, or delete what is there with `pakshi destroy`.",
    });
  }
  if (tables.includes("pakshi_restores")) {
    const [[row] = []] = yield* askDatabase(database, [
      { sql: `SELECT 1 FROM pakshi_restores WHERE id = ? AND restored_at > 0`, params: [id] },
    ]);
    if (row) return "whole" as const;
  }
  return yield* new RestoreRefused({
    reason:
      "This site already has a database, and a restore never overwrites one. Choose another name in pakshi.json, or delete the site and its data with `pakshi destroy`.",
  });
});

/** The rows of all tables, in an order that is the same each time. */
function* rowsOf(database: DatabaseSync, tables: readonly Table[]): Generator<DatabaseStatement> {
  const Row = Schema.Struct({ row: Schema.String });
  for (const table of tables) {
    const { name, columns, key } = table;
    const all = database.prepare(
      `SELECT json_array(${columns.join(", ")}) AS row FROM ${quoted(name)} ORDER BY ${key.join(", ")}`,
    );
    const sql = insertRows(table);
    let waiting: string[] = [];
    let bytes = 0;
    for (const found of all.iterate()) {
      const { row } = Schema.decodeUnknownSync(Row)(found);
      const size = Buffer.byteLength(row) + 1;
      if (waiting.length && bytes + size > largestText) {
        yield { sql, params: [`[${waiting.join(",")}]`] };
        waiting = [];
        bytes = 0;
      }
      if (size > largestText) {
        // As JSON it is too large for one value, and its own values aren't.
        yield {
          sql: `INSERT OR IGNORE INTO ${quoted(name)} (${columns.join(", ")})
            VALUES (${columns.map(() => "?").join(", ")})`,
          params: Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.Json)))(row),
        };
        continue;
      }
      waiting.push(row);
      bytes += size;
    }
    if (waiting.length) yield { sql, params: [`[${waiting.join(",")}]`] };
  }
}

/**
 * What one request carries. Each request takes half a second, and most of a site's tables have only
 * a few rows.
 */
function* stepsOf(statements: Iterable<DatabaseStatement>) {
  let step: DatabaseStatement[] = [];
  let bytes = 0;
  for (const statement of statements) {
    const size = Buffer.byteLength(JSON.stringify(statement));
    if (step.length && bytes + size > largestText) {
      yield { statements: step, bytes };
      step = [];
      bytes = 0;
    }
    step.push(statement);
    bytes += size;
  }
  if (step.length) yield { statements: step, bytes };
}

const createTables = (schema: readonly SchemaItem[], id: string): readonly DatabaseStatement[] => [
  ...[...tableStatements(schema), ...otherStatements(schema, "index")].map((sql) => ({ sql })),
  { sql: `CREATE TABLE ${progressTable} (id TEXT NOT NULL, step INTEGER NOT NULL)` },
  { sql: `INSERT INTO ${progressTable} VALUES (?, 0)`, params: [id] },
];

const loadDatabase = Effect.fnUntraced(function* (
  database: string,
  { id }: Backup,
  at: BackupFolder,
  without: readonly string[],
  progress: number | null,
) {
  const report = yield* Progress;
  const local = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(at.database, { readOnly: true })),
    (opened) => Effect.sync(() => opened.close()),
  );
  if (!local.prepare("SELECT 1 FROM pakshi_restores WHERE id = ?").get(id))
    return yield* new RestoreRefused({
      reason: `${at.folder} has parts of two backups, because the last one stopped. Make it again with \`pakshi backup\`.`,
    });
  const schema = readSchema(local);
  if (progress === null) yield* askDatabase(database, createTables(schema, id));
  let step = 0;
  let bytes = 0;
  for (const { statements, bytes: size } of stepsOf(rowsOf(local, readTables(local, without)))) {
    step += 1;
    bytes += size;
    if (step <= (progress ?? 0)) continue;
    if (step % 10 === 0) yield* report(`Saving the records, ${(bytes / 1e6).toFixed(1)} MB so far`);
    // If the answer gets lost, the same rows come again and are ignored.
    yield* askDatabase(database, [
      ...statements,
      { sql: `UPDATE ${progressTable} SET step = ?`, params: [step] },
    ]);
  }
  const now = yield* Clock.currentTimeMillis;
  yield* askDatabase(database, [
    ...otherStatements(schema, "trigger").map((sql) => ({
      sql: sql.replace(/^CREATE TRIGGER /u, "CREATE TRIGGER IF NOT EXISTS "),
    })),
    { sql: `UPDATE pakshi_restores SET restored_at = ? WHERE id = ?`, params: [now, id] },
    { sql: `DROP TABLE IF EXISTS ${progressTable}` },
  ]);
});

const keysAtOnce = 200;

const uploadFiles = Effect.fnUntraced(function* (client: RuntimeClient, at: BackupFolder) {
  const fs = yield* FileSystem.FileSystem;
  const report = yield* Progress;
  const keys = (yield* fs.readDirectory(at.files)).map(decodeURIComponent);
  for (let start = 0; start < keys.length; start += keysAtOnce) {
    const some = keys.slice(start, start + keysAtOnce);
    yield* report(`Uploading files, ${start} of ${keys.length} done`);
    const known = new Set(yield* client.knownFiles(some));
    yield* Effect.forEach(
      some.filter((key) => !known.has(key)),
      (key) => client.writeFile(key, at.fileOf(key)),
      { concurrency: 8, discard: true },
    );
  }
});

/** A new site can have a newer Pakshi than the backup, but not an older one. */
const checkVersion = Effect.fnUntraced(function* (client: RuntimeClient, backup: Backup) {
  const { migrations } = yield* client.about;
  const isNewer = Object.entries(backup.migrations).some(
    ([module, number]) => number > (migrations[module] ?? 0),
  );
  if (isNewer)
    return yield* new RestoreRefused({
      reason: `The backup is from a newer version of Pakshi, ${backup.runtime}. Install that version or a later one.`,
    });
});

/**
 * Puts a backup into a new site and deploys the site with it. The data goes in before the Runtime
 * has any work, and then the usual deployment runs the migrations that are newer than the backup.
 */
export const restoreSite = Effect.fn("restoreSite")(
  function* (deployment: Deployment, folder: string) {
    const at = yield* openFolder(folder);
    const backup = yield* readBackup(at);
    const plan = yield* planDeployment(deployment);
    const { database } = plan.found;
    // Before anything is made for it.
    if (database !== null) yield* readProgress(database, backup);

    const deployed = yield* deploySite(
      plan,
      Effect.fnUntraced(function* ({ database, client }) {
        yield* checkVersion(client, backup);
        const { rules } = yield* client.about;
        const progress = yield* readProgress(database, backup);
        if (progress !== "whole")
          yield* Effect.scoped(loadDatabase(database, backup, at, rules.without, progress));
        yield* uploadFiles(client, at);
      }),
    );
    const { site, runtime } = yield* lookAtLiveSite(deployment.name);
    const set = [...secretNames(site.live), ...secretNames(runtime.live)];
    return {
      ...deployed,
      takenAt: backup.takenAt,
      workflows: backup.workflows,
      /** Secrets that the site had before, and that this one doesn't have yet. */
      missingSecrets: [...backup.secrets.site, ...backup.secrets.runtime].filter(
        (name) => !set.includes(name),
      ),
    };
  },
  Effect.catchTag("PlatformError", ({ message }) =>
    Effect.fail(new RestoreRefused({ reason: `The backup can't be read: ${message}.` })),
  ),
);
