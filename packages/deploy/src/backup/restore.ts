import { DatabaseSync } from "node:sqlite";

import type { Migrations } from "@repo/definition/deployment-api";
import { ownFolder, restoredTable, restoringTable, quoted } from "@repo/definition/hosting";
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
import { type Backup, type BackupFolder, openFolder, readBackup } from "./folder.ts";
import { type AskDatabase, readProgress } from "./progress.ts";
import {
  insertRows,
  otherStatements,
  readSchema,
  readTables,
  type SchemaItem,
  type Table,
  tableStatements,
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
  ...[...tableStatements(schema), ...otherStatements(schema, "index")].map((sql) => ({ sql })),
  { sql: `CREATE TABLE ${restoringTable} (id TEXT NOT NULL, step INTEGER NOT NULL)` },
  { sql: `INSERT INTO ${restoringTable} VALUES (?, 0)`, params: [id] },
];

const loadDatabase = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  { at, about: { id } }: OpenedBackup,
  without: readonly string[],
  progress: Exclude<Effect.Success<ReturnType<typeof readProgress>>, { kind: "whole" }>,
) {
  const local = yield* Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(at.database, { readOnly: true })),
    (opened) => Effect.sync(() => opened.close()),
  );
  if (!local.prepare("SELECT 1 FROM pakshi_restores WHERE id = ?").get(id))
    return yield* new RestoreRefused({
      reason: `${at.folder} has parts of two backups, because the last one stopped. Make it again with \`npx pakshi backup\`.`,
    });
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
    ...otherStatements(schema, "trigger").map((sql) => ({
      sql: sql.replace(/^CREATE TRIGGER /u, "CREATE TRIGGER IF NOT EXISTS "),
    })),
  ];
});

const fileKeys = Effect.fnUntraced(function* ({ files }: BackupFolder) {
  const fs = yield* FileSystem.FileSystem;
  return (yield* fs.readDirectory(files)).map(decodeURIComponent);
});

const keysAtOnce = 200;

const uploadFiles = Effect.fnUntraced(function* <E, R>(
  runtime: Pick<BackupCalls<E, R>, "knownFiles" | "writeFile">,
  at: BackupFolder,
  erased: ReadonlySet<string>,
) {
  const all = yield* fileKeys(at);
  const keys = all.filter((key) => !erased.has(key));
  for (let start = 0; start < keys.length; start += keysAtOnce) {
    const some = keys.slice(start, start + keysAtOnce);
    yield* report(`Uploading files, ${start} of ${keys.length} done`);
    const known = new Set(yield* runtime.knownFiles(some));
    yield* Effect.forEach(
      some.filter((key) => !known.has(key)),
      (key) => runtime.writeFile(key, at.fileOf(key)),
      { concurrency: 8, discard: true },
    );
  }
  return all.filter((key) => erased.has(key));
});

/** A new site can have a newer Pakshi than the backup, but not an older one. */
const checkVersion = Effect.fnUntraced(function* (
  { migrations }: { readonly migrations: typeof Migrations.Type },
  backup: Backup,
) {
  const missing = Object.keys(backup.migrations).filter((module) => !(module in migrations));
  // Only a module by another author has a hyphen in its ID.
  const added = missing.filter((module) => module.includes("-"));
  if (added.length)
    return yield* new RestoreRefused({
      reason: `The backup has the data of ${added.join(", ")}, and this site doesn't add that module. Add it to \`modules\` in src/site.ts, build the site again, and restore the backup then. You can take the module out afterwards.`,
    });
  const isNewer = Object.entries(backup.migrations).some(
    ([module, number]) => number > (migrations[module] ?? 0),
  );
  if (isNewer)
    return yield* new RestoreRefused({
      reason: `The backup is from a newer version of Pakshi, ${backup.runtime}, than this site would get. Update \`@pakshi/cli\`. On Pakshi Cloud, wait until it has that version.`,
    });
});

/** A file of the backup can't be read. */
const unreadable = ({ message }: { readonly message: string }) =>
  Effect.fail(new RestoreRefused({ reason: `The backup can't be read: ${message}.` }));

/** A complete backup on this computer. */
export const openBackup = Effect.fn("openBackup")(
  function* (folder: string) {
    const at = yield* openFolder(folder);
    const about = yield* readBackup(at);
    const keys = yield* fileKeys(at);
    const planted = keys.find((key) => key.startsWith(ownFolder));
    if (planted !== undefined)
      return yield* new RestoreRefused({
        reason: `The folder has the file ${planted}, which no backup has. Somebody has put it there to get into your site. Only use a backup that you made yourself.`,
      });
    if (keys.length !== about.files)
      return yield* new RestoreRefused({
        reason: "The backup folder does not have all its files. Download it again.",
      });
    return { at, about };
  },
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

/** Puts the records and the files of a backup into a new site. It can stop anywhere and run again. */
export const fillSite = Effect.fn("fillSite")(
  function* <E extends KnownError, R>(
    runtime: NewSite<E, R>,
    backup: OpenedBackup,
    erased: Erasures,
  ) {
    const ask = runtime.askDatabase;
    const { supported } = yield* runtime.about;
    yield* checkVersion(supported, backup.about);
    const progress = yield* readProgress(ask, backup.about.id);
    const last =
      progress.kind === "whole"
        ? null
        : yield* Effect.scoped(loadDatabase(ask, backup, supported.without, progress));
    const omitted = yield* uploadFiles(runtime, backup.at, new Set(erased.files));
    if (backup.about.hasPeople) {
      const ids = erased.accounts;
      for (let i = 0; i < ids.length; i += 1000)
        yield* ask([
          {
            sql: "INSERT OR IGNORE INTO accounts_erased SELECT value FROM json_each(?)",
            params: [JSON.stringify(ids.slice(i, i + 1000))],
          },
        ]);
    }
    if (last !== null) {
      const { id } = backup.about;
      yield* ask([
        ...last,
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
    return {
      erasedFiles: [...backup.about.erasedFiles, ...omitted],
      missing: backup.about.missing,
    };
  },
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
  erasedSince: (source: Backup) => Effect.Effect<Erasures, E, R>,
) {
  const backup = yield* openBackup(folder);
  const { id, takenAt, workflows } = backup.about;
  const erased = yield* erasedSince(backup.about);
  const plan = yield* planDeployment(deployment);
  // Before anything is made for it.
  const { runtime: there, bucket } = plan.found;
  if (there?.label && bucket !== null)
    yield* readProgress((yield* openRuntime(there, bucket)).askDatabase, id);

  let files = { erasedFiles: backup.about.erasedFiles, missing: backup.about.missing };
  const deployed = yield* deploySite(plan, (client) =>
    Effect.map(fillSite(client, backup, erased), (found) => {
      files = found;
    }),
  );
  const { site, runtime } = yield* lookAtLiveSite(deployment.name);
  const known = [...secretNames(site.live), ...secretNames(runtime.live)];
  return { ...deployed, ...files, takenAt, workflows, missingSecrets: secretsToSet(backup, known) };
});
