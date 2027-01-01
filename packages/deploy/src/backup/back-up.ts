import { randomUUID } from "node:crypto";

import {
  readMigrationsSql,
  rewindingTable,
  quoted,
  snapshotPrefix,
} from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { isDay } from "@repo/definition/time";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Account } from "../cloudflare/account.ts";
import { exportObject } from "../cloudflare/objects.ts";
import { report } from "../progress.ts";
import {
  type BackupCalls,
  type DatabaseCalls,
  openRuntime,
} from "../site/asking/runtime-client.ts";
import { NotDeployed } from "../site/errors.ts";
import { findRuntime } from "../site/finding/look.ts";
import { siteObjectClass } from "../site/versions/bindings.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { BackupFailed, type KnownError, NotWhole } from "./errors.ts";
import {
  type Backup,
  type BackupFolder,
  checksum,
  claimFolder,
  finishBackup,
  type Manifest,
  openFolder,
  splitManifest,
  WantedFiles,
} from "./folder.ts";
import { openCopy, takeNight } from "./night.ts";
import { unpackExport } from "./unpack-export.ts";

const InCopy = Schema.Struct({
  source: Schema.NullOr(Schema.String),
  hasPeople: Schema.Boolean,
  wanted: WantedFiles,
  definition: Schema.fromJsonString(SiteDefinitionSchema),
});

const validFiles = Schema.is(WantedFiles);

const downloadFiles = Effect.fnUntraced(function* <E, R>(
  { fileOf }: BackupFolder,
  runtime: Pick<BackupCalls<E, R>, "readFile">,
  wanted: WantedFiles,
  previous: Manifest["files"] = [],
) {
  const earlier = new Map(previous.map((file) => [file.key, file]));
  let done = 0;
  const downloaded = yield* Effect.forEach(
    wanted,
    Effect.fnUntraced(function* ({ key, bytes }) {
      const path = fileOf(key);
      const saved = earlier.get(key);
      if (saved && saved.bytes === bytes) {
        const actual = yield* checksum(path);
        if (actual.sha256 === saved.sha256) return saved;
      }
      done += 1;
      if (done % 100 === 0) yield* report(`Downloading file ${done} of ${wanted.length}`);
      if (!(yield* runtime.readFile(key, path))) return key;
      const actual = yield* checksum(path);
      if (actual.bytes !== bytes)
        return yield* new BackupFailed({ detail: `The file ${key} didn't arrive whole.` });
      return { key, ...actual };
    }),
    { concurrency: 8 },
  );
  return {
    files: downloaded.filter((file) => typeof file !== "string"),
    missing: downloaded.filter((file) => typeof file === "string"),
  };
});

/** Files that were deleted since an earlier backup into the same folder must not stay in it. */
const removeOthers = Effect.fnUntraced(function* ({ files }: BackupFolder, wanted: WantedFiles) {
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
  readonly runtime: Pick<BackupCalls<E, R>, "about" | "listFiles" | "readFile" | "erased"> &
    Pick<DatabaseCalls<E, R>, "momentNow">;
  /**
   * Saves Cloudflare's own export of the site's object at a bookmark as a file: a ZIP with the
   * database of that moment. The site doesn't notice it. `false` if Cloudflare's copy doesn't have
   * the moment yet.
   */
  readonly exportTo: (path: string, bookmark: string) => Effect.Effect<boolean, CopyE, CopyR>;
}

/** An account may start ten exports a minute, and one that isn't ready counts. So: every 15 seconds. */
const pausesBetweenExports = 3;
const pause = "5 seconds";
/** Cloudflare's copy had a moment after one to two minutes when it was measured. */
const mostExports = 24;

/** The moment of now, if a copy of it would be a backup. */
const wholeMoment = Effect.fnUntraced(function* <E, R>({
  runtime,
}: {
  readonly runtime: Pick<DatabaseCalls<E, R>, "momentNow">;
}) {
  const { unfinished, ...moment } = yield* runtime.momentNow;
  return unfinished ? yield* new NotWhole({ unfinished }) : moment;
});

/** What Cloudflare sends for a database that goes to `path`. */
const exportAt = (path: string) => ({ folder: `${path}.export`, zip: `${path}.export.zip` });

/**
 * Cloudflare's copy has all sessions, and the key that the site signs them with. Together they let
 * somebody in, so none of it stays after a backup, however that ends.
 */
const removeCopies = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const { folder, zip } = exportAt(path);
  yield* Effect.forEach([zip, folder, path], (left) =>
    fs.remove(left, { recursive: true, force: true }),
  );
});

/**
 * Brings the database into `path` as it was at one moment, and returns the time of that moment.
 * Cloudflare copies it, so no visitor and no member of staff waits.
 */
const takeExport = Effect.fnUntraced(function* <
  E extends KnownError,
  R,
  CopyE extends KnownError,
  CopyR,
>(site: SiteToBackUp<E, R, CopyE, CopyR>, path: string) {
  const fs = yield* FileSystem.FileSystem;
  const { folder, zip } = exportAt(path);
  const { bookmark, at } = yield* wholeMoment(site);
  for (let tries = 1; !(yield* site.exportTo(zip, bookmark)); tries += 1) {
    if (tries === mostExports)
      return yield* new BackupFailed({
        detail: "Cloudflare still can't give a copy of the database as it was when this began.",
      });
    if (tries === 1)
      yield* report(
        "Waiting until Cloudflare has this moment in its own copy, for one to two minutes",
      );
    for (let paused = 0; paused < pausesBetweenExports; paused += 1) yield* Effect.sleep(pause);
  }
  yield* fs.makeDirectory(folder, { recursive: true });
  yield* fs.chmod(folder, 0o700);
  const shown = yield* Effect.tryPromise({
    try: () => unpackExport(zip, folder),
    catch: (error) =>
      new BackupFailed({
        detail: `Cloudflare's copy of the database can't be read: ${String(error)}`,
      }),
  });
  if (shown !== bookmark)
    return yield* new BackupFailed({
      detail: "Cloudflare gave a copy of the database from another moment than the one asked for.",
    });
  yield* Effect.scoped(
    Effect.gen(function* () {
      // SQLite brings in what `main.sqlite-wal` has, and then the database is one file.
      const copy = yield* openCopy(`${folder}/main.sqlite`);
      copy.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode = DELETE");
    }),
  );
  yield* fs.rename(`${folder}/main.sqlite`, path);
  return at;
});

export const openToBackUp = Effect.fn("openToBackUp")(function* (name: string) {
  const { site, runtime, bucket, release: known } = yield* findRuntime(name);
  const { id: account } = yield* Account;
  const live = yield* openRuntime(runtime, bucket);
  const release = known ?? (yield* live.status).live;
  if (release === null) return yield* new NotDeployed({ site: name });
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
        site: secretNames(site.live),
        runtime: secretNames(runtime.live),
      },
    },
    runtime: live,
    exportTo: (path: string, bookmark: string) =>
      Effect.flatMap(exportObject(namespace, bookmark), (copy) =>
        copy
          ? Effect.as(Stream.run(copy, fs.sink(path, { mode: 0o600 })), true)
          : Effect.succeed(false),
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
    night: string | null = null,
  ) {
    if (night !== null && !isDay(night))
      return yield* new BackupFailed({ detail: "Give --night a UTC date such as 2026-12-26." });
    const target = yield* openFolder(folder);
    const at = yield* claimFolder(target, site.from);
    const unfinished = `${at.database}.part`;
    yield* Effect.acquireRelease(removeCopies(unfinished), () =>
      Effect.ignore(removeCopies(unfinished)),
    );
    const current = Effect.gen(function* () {
      const about = yield* site.runtime.about;
      yield* wholeMoment(site);
      // A file can be deleted soon after its rows are copied.
      yield* report("Downloading files");
      const listed = yield* site.runtime.listFiles;
      if (!validFiles(listed))
        return yield* new BackupFailed({ detail: "The site's file list is invalid." });
      const downloaded = yield* downloadFiles(at, site.runtime, listed);
      yield* report("Asking Cloudflare for a copy of the records, while the site goes on");
      const takenAt = yield* takeExport(site, unfinished);
      return {
        ...about,
        takenAt,
        release: site.from.release,
        missing: [],
        files: null,
        previous: downloaded.files,
      };
    });
    const snapshot = yield* night === null ? current : takeNight(site.runtime, unfinished, night);
    const { version, migrations, rules, takenAt, release, missing: knownMissing, files } = snapshot;
    const id = randomUUID();
    const erasures = "accounts" in migrations ? yield* site.runtime.erased : null;
    const { wanted, definition, source, hasPeople } = yield* Effect.gen(function* () {
      const copy = yield* openCopy(unfinished);
      const installed = copy.prepare(readMigrationsSql).all();
      if (
        installed.length !== Object.keys(migrations).length ||
        installed.some(
          ({ module, number }) => typeof module !== "string" || migrations[module] !== number,
        )
      )
        return yield* new BackupFailed({
          detail: "The modules in the database changed while the backup was being made.",
        });
      // What is deleted here must not stay in the file.
      copy.exec("PRAGMA secure_delete = ON");
      // A manual export can fall in the middle of a nightly snapshot.
      const temporary = copy
        .prepare(
          "SELECT type,name FROM sqlite_schema WHERE name GLOB ? AND type IN ('table','trigger') ORDER BY type DESC",
        )
        .all(snapshotPrefix + "*");
      for (const row of temporary)
        copy.exec(`DROP ${String(row["type"])} ${quoted(String(row["name"]))}`);
      // The signing key lives in Cloudflare's own tables.
      for (const table of ["_cf_KV", "_cf_METADATA", rewindingTable])
        copy.exec(`DROP TABLE IF EXISTS ${table}`);
      for (const table of rules.without) copy.exec(`DELETE FROM ${quoted(table)}`);
      // The rules read there which time the copy shows.
      copy.prepare("INSERT INTO pakshi_restores VALUES (?, ?, 0)").run(id, takenAt);
      const source =
        "backups" in migrations
          ? (copy.prepare("SELECT source FROM pakshi_backups").get()?.["source"] ?? null)
          : null;
      const hasPeople =
        "accounts" in migrations && !!copy.prepare("SELECT 1 FROM accounts LIMIT 1").get();
      if (erasures) {
        const save = copy.prepare("INSERT OR IGNORE INTO accounts_erased VALUES (?)");
        for (const id of erasures.accounts) save.run(id);
      }
      for (const sql of [...rules.afterwards, ...rules.withoutKey]) copy.exec(sql);
      const found = rules.files.flatMap((sql) => copy.prepare(sql).all());
      const stored = copy
        .prepare("SELECT definition FROM pakshi_releases WHERE number = ?")
        .get(release);
      // Without the room that the deleted rows had.
      copy.exec("VACUUM");
      return { source, hasPeople, wanted: found, definition: stored?.["definition"] };
    }).pipe(
      Effect.scoped,
      Effect.flatMap(Schema.decodeUnknownEffect(InCopy)),
      Effect.catchTag("SchemaError", () =>
        Effect.fail(
          new BackupFailed({ detail: "The file list or release in the database is unreadable." }),
        ),
      ),
    );
    yield* report("Downloading files that were new");
    const erased = new Set(erasures?.files);
    const erasedFiles = wanted.filter(({ key }) => erased.has(key)).map((file) => file.key);
    const named = new Map(files?.map(({ key, bytes }) => [key, bytes]));
    if (
      files &&
      (wanted.length !== files.length || wanted.some(({ key, bytes }) => named.get(key) !== bytes))
    )
      return yield* new BackupFailed({ detail: "The file list does not match the records." });
    const available = wanted.filter(({ key }) => !erased.has(key));
    const { files: saved, missing } = yield* downloadFiles(
      at,
      site.runtime,
      available,
      files === null ? snapshot.previous : [],
    );
    const expected = new Set<string>(knownMissing);
    if (missing.some((key) => !expected.has(key)))
      return yield* new BackupFailed({
        detail: "The files do not match the records. Missing: " + missing.join(", ") + ".",
      });
    yield* removeOthers(at, saved);

    const backup: Manifest = {
      format: 2,
      id,
      ...site.from,
      release,
      takenAt,
      runtime: version,
      migrations,
      requiredModules: Object.values(definition.modules ?? {}).map(({ id }) => id),
      source,
      hasPeople,
      missing,
      erasedFiles,
      files: saved,
      database: yield* checksum(unfinished),
      workflows: definition.handlers.workflows.map((workflow) => workflow.name),
    };
    yield* finishBackup(at, backup, target);
    return splitManifest(backup).about;
  },
  Effect.scoped,
  Effect.catchTag("PlatformError", ({ message }) =>
    Effect.fail(new BackupFailed({ detail: `${message}.` })),
  ),
);
