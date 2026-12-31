import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import type { Migrations } from "@repo/definition/deployment-api";
import {
  accessRevision,
  blockRevision,
  restoredTable,
  restoringTable,
  quoted,
} from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { deploySite } from "../deploy.ts";
import { type Deployment, planDeployment } from "../plan.ts";
import { report } from "../progress.ts";
import {
  type BackupCalls,
  type DatabaseCalls,
  type DatabaseStatement,
  openRuntime,
} from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { type KnownError, RestoreRefused } from "./errors.ts";
import {
  type Backup,
  type BackupFolder,
  type Contents,
  checksum,
  type Manifest,
  openFolder,
  readBackup,
} from "./folder.ts";
import { type AskDatabase, readAs, readProgress } from "./progress.ts";
import { checkRestoreSource, type ReadRestoreSource } from "./restore-source.ts";
import { readStaffRevision } from "./staff.ts";
import {
  indexStatements,
  insertRows,
  readSchema,
  readTables,
  type SchemaItem,
  type Table,
  tableStatements,
  viewsAndTriggers,
} from "./tables.ts";

/** One request carries this much, and so does one value unless a single row is larger. */
const largestText = 1_900_000;

const Values = Schema.Array(Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])));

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
          params: Schema.decodeSync(Schema.fromJsonString(Values))(row),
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
  ...[...tableStatements(schema), ...indexStatements(schema)].map((sql) => ({ sql })),
  { sql: `CREATE TABLE ${restoringTable} (id TEXT NOT NULL, step INTEGER NOT NULL)` },
  { sql: `INSERT INTO ${restoringTable} VALUES (?, 0)`, params: [id] },
];

const loadDatabase = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  local: DatabaseSync,
  id: string,
  without: readonly string[],
  progress: Exclude<Effect.Success<ReturnType<typeof readProgress>>, { kind: "whole" }>,
) {
  const schema = readSchema(local);
  if (progress.kind === "empty") yield* ask(createTables(schema, id));
  let step = 0;
  let bytes = 0;
  for (const { statements, bytes: size } of stepsOf(rowsOf(local, readTables(local, without)))) {
    step += 1;
    bytes += size;
    if (progress.kind === "loading" && step <= progress.step) continue;
    if (step % 10 === 0) yield* report(`Saving the records, ${(bytes / 1e6).toFixed(1)} MB so far`);
    // If the answer gets lost, the same rows come again and are ignored.
    yield* ask([...statements, { sql: `UPDATE ${restoringTable} SET step = ?`, params: [step] }]);
  }
  return [
    // An external content index has no rows of its own, and the triggers were off while copying.
    ...schema.flatMap(({ name, sql }) =>
      sql.startsWith("CREATE VIRTUAL TABLE") && name.startsWith("pakshi_folded_")
        ? [{ sql: `INSERT INTO ${quoted(name)}(${quoted(name)}) VALUES ('rebuild')` }]
        : [],
    ),
    ...viewsAndTriggers(schema).map((sql) => ({
      sql: sql.replace(/^CREATE (?:VIEW|TRIGGER) /u, "$&IF NOT EXISTS "),
    })),
  ];
});

const keysAtOnce = 200;

const destinationConflict = (detail: string) =>
  new RestoreRefused({
    reason: `${detail} Keep this destination private and restore into a new, empty site.`,
  });

const uploadFiles = Effect.fnUntraced(function* <E, R>(
  runtime: Pick<BackupCalls<E, R>, "knownFiles" | "writeFile">,
  at: BackupFolder,
  files: Manifest["files"],
  absent: readonly string[],
) {
  for (let start = 0; start < absent.length; start += keysAtOnce) {
    const [unexpected] = yield* runtime.knownFiles(absent.slice(start, start + keysAtOnce));
    if (unexpected)
      return yield* destinationConflict(
        `The destination contains ${unexpected.key}, which was erased or missing.`,
      );
  }
  for (let start = 0; start < files.length; start += keysAtOnce) {
    const some = files.slice(start, start + keysAtOnce);
    yield* report(`Uploading files, ${start} of ${files.length} done`);
    const known = yield* runtime.knownFiles(some.map(({ key }) => key));
    const receipts = new Map(known.map((file) => [file.key, file]));
    yield* Effect.forEach(
      some,
      Effect.fnUntraced(function* (file) {
        let stored = receipts.get(file.key);
        if (!stored) {
          const path = at.fileOf(file.key);
          yield* verifyContents(path, file);
          stored = yield* runtime.writeFile(file, path);
        }
        if (stored.key !== file.key || stored.bytes !== file.bytes || stored.sha256 !== file.sha256)
          return yield* destinationConflict(
            `Pakshi can't verify ${file.key} at the destination against this backup.`,
          );
      }),
      { concurrency: 8, discard: true },
    );
  }
});

/** A new site can have a newer Pakshi than the backup, but not an older one. */
const checkVersion = Effect.fnUntraced(function* (
  { migrations }: { readonly migrations: typeof Migrations.Type },
  backup: Backup,
) {
  const missing = backup.requiredModules.filter((module) => !Object.hasOwn(migrations, module));
  if (missing.length)
    return yield* new RestoreRefused({
      reason: `The saved release uses ${missing.join(", ")}. Add the missing modules to \`modules\` in src/site.ts, build the site again, and restore the backup then.`,
    });
  const isNewer = Object.entries(backup.migrations).some(([module, number]) => {
    const supported = migrations[module];
    return supported === undefined ? !module.includes("-") : number > supported;
  });
  if (isNewer)
    return yield* new RestoreRefused({
      reason: `The backup is from a newer version of Pakshi, ${backup.runtime}, than this site would get. Update \`@pakshi/cli\`. On Pakshi Cloud, wait until it has that version.`,
    });
});

/** A file of the backup can't be read. */
const unreadable = ({ message }: { readonly message: string }) =>
  Effect.fail(new RestoreRefused({ reason: `The backup can't be read: ${message}.` }));

const verifyContents = Effect.fnUntraced(function* (path: string, expected: Contents) {
  const fs = yield* FileSystem.FileSystem;
  const { type, size } = yield* fs.lstat(path);
  if (
    type !== "File" ||
    Number(size) !== expected.bytes ||
    (yield* checksum(path)).sha256 !== expected.sha256
  )
    return yield* new RestoreRefused({
      reason: `The file ${path} does not match the backup. Recover the original file before retrying.`,
    });
});

const openVerified = Effect.fnUntraced(function* (at: BackupFolder) {
  const { about, files, database, sha256 } = yield* readBackup(at);
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.readDirectory(at.folder)).some((name) => name.startsWith("database.sqlite-")))
    return yield* new RestoreRefused({ reason: "The backup needs a single database.sqlite file." });
  yield* verifyContents(at.database, database);
  const unreadableDatabase = () =>
    new RestoreRefused({ reason: "The backup database is unreadable. Download it again." });
  const local = yield* Effect.acquireRelease(
    Effect.try({
      try: () => new DatabaseSync(at.database, { readOnly: true }),
      catch: unreadableDatabase,
    }),
    (opened) => Effect.sync(() => opened.close()),
  );
  const marker = yield* Effect.try({
    try: () => {
      local.exec("BEGIN");
      return local
        .prepare("SELECT 1 FROM pakshi_restores WHERE id = ? AND taken_at = ? AND restored_at = 0")
        .get(about.id, about.takenAt);
    },
    catch: unreadableDatabase,
  });
  if (!marker)
    return yield* new RestoreRefused({
      reason: `${at.folder} has parts of two backups. Download the backup again.`,
    });
  const names = new Set(files.map(({ key }) => encodeURIComponent(key)));
  const entries = yield* fs.readDirectory(at.files);
  if (entries.length !== names.size || entries.some((name) => !names.has(name)))
    return yield* new RestoreRefused({
      reason: "The files in the folder do not match the backup. Download it again.",
    });
  yield* Effect.forEach(files, (file) => verifyContents(at.fileOf(file.key), file), {
    concurrency: 8,
    discard: true,
  });
  return { about, files, sha256, local };
});

const readEntry = Schema.decodeUnknownSync(Schema.Struct({ entry: Schema.String }));

/** A complete backup on this computer. */
export const openBackup = Effect.fn("openBackup")(
  function* (folder: string) {
    const at = yield* openFolder(folder);
    const { about, sha256, local } = yield* openVerified(at);
    const read = (sql: string) =>
      local
        .prepare(sql)
        .iterate()
        .map((row) => readEntry(row));
    const revision = yield* readStaffRevision(about.migrations, (statements) =>
      Effect.try({
        try: () =>
          statements.map(({ sql, params = [] }) =>
            local
              .prepare(sql)
              .all(...params)
              .map((row) => [readEntry(row).entry]),
          ),
        catch: () =>
          new RestoreRefused({
            reason:
              "Pakshi couldn't read staff access in this backup. Make a new backup of the original site.",
          }),
      }),
    );
    const access = yield* Effect.try({
      try: () => ({
        accessRevision:
          "access" in about.migrations ? accessRevision(read, createHash("sha256")) : null,
        blockRevision: about.hasPeople ? blockRevision(read, createHash("sha256")) : null,
      }),
      catch: () =>
        new RestoreRefused({
          reason:
            "Pakshi couldn't read account access in this backup. Make a new backup of the original site.",
        }),
    });
    return { at, about: { ...about, staffRevision: revision, ...access }, sha256 };
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", unreadable),
);
export type OpenedBackup = Effect.Success<ReturnType<typeof openBackup>>;

/** What a site without a release takes the data of a backup through. */
export type NewSite<E, R> = Pick<BackupCalls<E, R>, "about" | "knownFiles" | "writeFile"> &
  Pick<DatabaseCalls<E, R>, "askDatabase">;

export interface Erasures {
  readonly accounts: readonly string[];
  readonly files: readonly string[];
}

const rememberErasures = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  table: "accounts_erased" | "files_erased",
  ids: readonly string[],
) {
  for (let i = 0; i < ids.length; i += 1000)
    yield* ask([
      {
        sql: `INSERT OR IGNORE INTO ${table} SELECT value FROM json_each(?)`,
        params: [JSON.stringify(ids.slice(i, i + 1000))],
      },
    ]);
});

const readErasedFiles = readAs(Schema.Tuple([Schema.String]));

/** Puts the records and the files of a backup into a new site. It can stop anywhere and run again. */
export const fillSite = Effect.fn("fillSite")(
  function* <E extends KnownError, R>(
    runtime: NewSite<E, R>,
    backup: OpenedBackup,
    erased: Erasures,
  ) {
    const checked = yield* openVerified(backup.at);
    if (checked.sha256 !== backup.sha256)
      return yield* new RestoreRefused({
        reason: "The backup changed during the restore. Start again.",
      });
    const ask = runtime.askDatabase;
    const { supported } = yield* runtime.about;
    yield* checkVersion(supported, backup.about);
    const progress = yield* readProgress(ask, backup.about.id);
    const last =
      progress.kind === "whole"
        ? null
        : yield* loadDatabase(ask, checked.local, backup.about.id, supported.without, progress);
    const removed = new Set([...backup.about.erasedFiles, ...erased.files]);
    if ("files" in backup.about.migrations) {
      const ids = [...removed]
        .filter((key) => key.startsWith("files/"))
        .map((key) => key.slice("files/".length));
      yield* rememberErasures(ask, "files_erased", ids);
      // A retry can have less evidence than an earlier attempt.
      if (progress.kind !== "empty") {
        const [rows] = yield* ask([{ sql: "SELECT id FROM files_erased" }]);
        for (const [id] of yield* readErasedFiles(rows)) removed.add("files/" + id);
      }
    }
    const erasedFiles = [...backup.about.erasedFiles];
    const available = [];
    for (const file of checked.files) {
      if (removed.has(file.key)) erasedFiles.push(file.key);
      else available.push(file);
    }
    const missing = [];
    for (const key of backup.about.missing) {
      if (removed.has(key)) erasedFiles.push(key);
      else missing.push(key);
    }
    yield* uploadFiles(runtime, backup.at, available, [...erasedFiles, ...missing]);
    if (backup.about.hasPeople) yield* rememberErasures(ask, "accounts_erased", erased.accounts);
    if (last !== null) {
      const { id } = backup.about;
      yield* ask([
        ...last,
        // The ownership counter belongs to the source project. A new project starts at zero.
        ...("staff" in backup.about.migrations
          ? [{ sql: "UPDATE staff_setup SET ownership = 0" }]
          : []),
        {
          // By the clock of the site's object, which also dates its payments.
          sql: `UPDATE pakshi_restores SET restored_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
        WHERE id = ?`,
          params: [id],
        },
        { sql: `CREATE TABLE IF NOT EXISTS ${restoredTable} (id TEXT NOT NULL)` },
        { sql: `DROP TABLE IF EXISTS ${restoringTable}` },
      ]);
    }
    return { erasedFiles, missing };
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", unreadable),
);

/** Secrets that the old site had, and that the new one doesn't have yet. */
export const secretsToSet = ({ about: { secrets } }: OpenedBackup, known: readonly string[]) =>
  [...secrets.site, ...secrets.runtime].filter((name) => !known.includes(name));

/**
 * Puts a backup into a new site and deploys the site with it. The data goes in before the Runtime
 * has any work, and then the usual deployment runs the migrations that are newer than the backup.
 */
export const restoreSite = Effect.fn("restoreSite")(function* <E extends KnownError, R>(
  deployment: Deployment,
  folder: string,
  readRestoreSource: ReadRestoreSource<E, R>,
) {
  const backup = yield* openBackup(folder);
  const { id, takenAt, workflows } = backup.about;
  const { erased, recheck } = yield* checkRestoreSource(backup.about, readRestoreSource);
  const plan = yield* planDeployment(deployment);
  // Before anything is made for it.
  const { runtime: there, bucket } = plan.found;
  if (there?.label && bucket !== null)
    yield* readProgress((yield* openRuntime(there, bucket)).askDatabase, id);

  let files = { erasedFiles: backup.about.erasedFiles, missing: backup.about.missing };
  const deployed = yield* deploySite(plan, {
    fill: (client) =>
      Effect.map(fillSite(client, backup, erased), (found) => {
        files = found;
      }),
    beforeSwitch: recheck,
  });
  const { site, runtime } = yield* lookAtLiveSite(deployment.name);
  const known = [...secretNames(site.live), ...secretNames(runtime.live)];
  return { ...deployed, ...files, takenAt, workflows, missingSecrets: secretsToSet(backup, known) };
});
