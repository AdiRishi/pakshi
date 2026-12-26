import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Account } from "../cloudflare/account.ts";
import { exportObject } from "../cloudflare/objects.ts";
import { Progress } from "../progress.ts";
import {
  type BackupCalls,
  type DatabaseCalls,
  openRuntime,
} from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { isOwnSecret, siteObjectClass } from "../site/versions/bindings.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { BackupFailed, type KnownError } from "./errors.ts";
import { type Backup, type BackupFolder, claimFolder, finishBackup, openFolder } from "./folder.ts";
import { quoted } from "./tables.ts";
import { unpackExport } from "./unpack-export.ts";

/** A file that the records of a site name. */
const WantedFile = Schema.Struct({ key: Schema.String, bytes: Schema.Int });
type WantedFile = typeof WantedFile.Type;

const InCopy = Schema.Struct({
  wanted: Schema.Array(WantedFile),
  definition: Schema.fromJsonString(SiteDefinitionSchema),
});

/** How many files travel at once. */
const atOnce = 8;

/**
 * Downloads the files that the folder doesn't have. A file never changes, so one of an earlier
 * backup, or of one that was stopped, is still right. Returns the keys that the bucket doesn't have.
 */
const downloadFiles = Effect.fnUntraced(function* <E, R>(
  { fileOf }: BackupFolder,
  runtime: Pick<BackupCalls<E, R>, "readFile">,
  wanted: readonly WantedFile[],
) {
  const fs = yield* FileSystem.FileSystem;
  const report = yield* Progress;
  const sizeOf = (key: string) =>
    fs.stat(fileOf(key)).pipe(
      Effect.map(({ size }) => Number(size)),
      Effect.orElseSucceed(() => -1),
    );
  let done = 0;
  const missing = yield* Effect.forEach(
    wanted,
    Effect.fnUntraced(function* ({ key, bytes }) {
      done += 1;
      if ((yield* sizeOf(key)) === bytes) return [];
      if (done % 100 === 0) yield* report(`Downloading file ${done} of ${wanted.length}`);
      if (!(yield* runtime.readFile(key, fileOf(key)))) return [key];
      if ((yield* sizeOf(key)) !== bytes)
        return yield* new BackupFailed({ detail: `The file ${key} didn't arrive whole.` });
      return [];
    }),
    { concurrency: atOnce },
  );
  return missing.flat();
});

/** Files that were deleted since an earlier backup into the same folder must not stay in it. */
const removeOthers = Effect.fnUntraced(function* (
  { files }: BackupFolder,
  wanted: readonly WantedFile[],
) {
  const fs = yield* FileSystem.FileSystem;
  const names = new Set(wanted.map(({ key }) => encodeURIComponent(key)));
  for (const name of yield* fs.readDirectory(files))
    if (!names.has(name)) yield* fs.remove(`${files}/${name}`);
});

/**
 * A live site, wherever it runs. Nothing has been changed when this exists. The copy of the
 * database comes another way than the files, so it can fail in other ways.
 */
export interface SiteToBackUp<E, R, CopyE = E, CopyR = R> {
  /** What the backup says about where it is from. */
  readonly from: Pick<Backup, "account" | "site" | "release" | "secrets">;
  readonly runtime: Pick<BackupCalls<E, R>, "about" | "listFiles" | "readFile"> &
    Pick<DatabaseCalls<E, R>, "momentNow">;
  /**
   * Saves Cloudflare's own export of the site's object as a file: a ZIP with the database as it was
   * some seconds ago. The site doesn't notice it.
   */
  readonly exportTo: (path: string) => Effect.Effect<void, CopyE, CopyR>;
}

/** Cloudflare's copy is some seconds behind, and an account may start ten exports a minute. */
const betweenExports = "7 seconds";
const mostExports = 9;

/**
 * Brings the database into `path` as it was at one moment, which is the one returned or up to some
 * seconds later. Cloudflare copies it, so no visitor and no member of staff waits.
 */
const takeExport = Effect.fnUntraced(function* <
  E extends KnownError,
  R,
  CopyE extends KnownError,
  CopyR,
>(site: SiteToBackUp<E, R, CopyE, CopyR>, path: string) {
  const fs = yield* FileSystem.FileSystem;
  const folder = `${path}.export`;
  const zip = `${folder}.zip`;
  const wanted = yield* site.runtime.momentNow;
  for (let tries = 1; ; tries += 1) {
    yield* fs.remove(folder, { recursive: true, force: true });
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.chmod(folder, 0o700);
    yield* site.exportTo(zip);
    const bookmark = yield* Effect.tryPromise({
      try: () => unpackExport(zip, folder),
      catch: (error) =>
        new BackupFailed({
          detail: `Cloudflare's copy of the database can't be read: ${String(error)}`,
        }),
    });
    yield* fs.remove(zip);
    // Bookmarks sort like the moments that they name.
    if (bookmark >= wanted.bookmark) break;
    if (tries === mostExports)
      return yield* new BackupFailed({
        detail: "Cloudflare's copy of the database stayed older than the moment of this backup.",
      });
    yield* Effect.sleep(betweenExports);
  }
  yield* Effect.sync(() => {
    // SQLite brings in what `main.sqlite-wal` has, and then the database is one file.
    const copy = new DatabaseSync(`${folder}/main.sqlite`);
    copy.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
    copy.close();
  });
  yield* fs.rename(`${folder}/main.sqlite`, path);
  yield* fs.remove(folder, { recursive: true });
  return wanted.at;
});

const ownNames = (names: readonly string[]) => names.filter((name) => !isOwnSecret(name));

export const openToBackUp = Effect.fn("openToBackUp")(function* (name: string) {
  const { site, runtime, bucket, release } = yield* lookAtLiveSite(name);
  const { id: account } = yield* Account;
  const live = (yield* openRuntime(runtime, bucket))();
  const namespace = runtime.live.bindings?.find(
    ({ class_name }) => class_name === siteObjectClass,
  )?.namespace_id;
  if (namespace === undefined)
    return yield* new BackupFailed({ detail: `${name} has no database yet. Deploy it first.` });
  const fs = yield* FileSystem.FileSystem;
  return {
    from: {
      account,
      site: name,
      release,
      secrets: {
        site: ownNames(secretNames(site.live)),
        runtime: ownNames(secretNames(runtime.live)),
      },
    },
    runtime: live,
    exportTo: (path: string) =>
      Effect.flatMap(exportObject(namespace), ({ stream }) =>
        Stream.run(stream, fs.sink(path, { mode: 0o600 })),
      ).pipe(
        Effect.catchTag("HttpClientError", ({ message }) =>
          Effect.fail(new BackupFailed({ detail: `The copy broke off on its way: ${message}.` })),
        ),
      ),
  };
});

/** Copies the data of a live site into a folder on this computer. */
export const backUp = Effect.fn("backUp")(
  function* <E extends KnownError, R, CopyE extends KnownError, CopyR>(
    site: SiteToBackUp<E, R, CopyE, CopyR>,
    folder: string,
  ) {
    const { version, migrations, rules } = yield* site.runtime.about;
    const at = yield* openFolder(folder);
    yield* claimFolder(at, site.from);
    const report = yield* Progress;

    // Before the rows, because a file can be deleted soon after they are copied.
    yield* report("Downloading files");
    yield* downloadFiles(at, site.runtime, yield* site.runtime.listFiles);

    const unfinished = `${at.database}.part`;
    const id = randomUUID();
    yield* report("Copying the records, while the site goes on");
    const takenAt = yield* takeExport(site, unfinished);
    const { wanted, definition } = yield* Effect.sync(() => {
      const copy = new DatabaseSync(unfinished);
      // What is deleted here must not stay in the file.
      copy.exec("PRAGMA secure_delete = ON");
      // Cloudflare's own tables: what the object keeps beside its database, such as its live Runtime.
      for (const table of ["_cf_KV", "_cf_METADATA"]) copy.exec(`DROP TABLE IF EXISTS ${table}`);
      for (const table of rules.without) copy.exec(`DELETE FROM ${quoted(table)}`);
      for (const sql of [...rules.afterwards, ...rules.withoutKey])
        copy.exec(sql.replaceAll("$moment", String(takenAt)));
      copy.prepare("INSERT INTO pakshi_restores VALUES (?, ?, 0)").run(id, takenAt);
      const found = rules.files.flatMap((sql) => copy.prepare(sql).all());
      const stored = copy
        .prepare("SELECT definition FROM pakshi_releases WHERE number = ?")
        .get(site.from.release);
      // Without the room that the deleted rows had.
      copy.exec("VACUUM");
      copy.close();
      return { wanted: found, definition: stored?.["definition"] };
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(InCopy)),
      Effect.catchTag("SchemaError", Effect.die),
    );
    yield* report("Downloading files that were new");
    const missing = yield* downloadFiles(at, site.runtime, wanted);
    yield* removeOthers(at, wanted);

    const backup: Backup = {
      format: 1,
      id,
      ...site.from,
      takenAt,
      runtime: version,
      migrations,
      files: wanted.length - missing.length,
      workflows: definition.handlers.workflows.map((workflow) => workflow.name),
    };
    yield* finishBackup(at, backup);
    return { ...backup, missingFiles: missing };
  },
  Effect.catchTag("PlatformError", ({ message }) =>
    Effect.fail(new BackupFailed({ detail: `${message}.` })),
  ),
);
