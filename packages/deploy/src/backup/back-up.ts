import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { Account } from "../cloudflare/account.ts";
import { Progress } from "../progress.ts";
import { type BackupCalls, openRuntime } from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { isOwnSecret } from "../site/versions/bindings.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { BackupFailed, type KnownError } from "./errors.ts";
import { type Backup, type BackupFolder, claimFolder, finishBackup, openFolder } from "./folder.ts";
import { loadExport } from "./load-export.ts";
import { quoted } from "./tables.ts";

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

/** A live site, wherever it runs. Nothing has been changed when this exists. */
export interface SiteToBackUp<E, R> {
  /** What the backup says about where it is from. */
  readonly from: Pick<Backup, "account" | "site" | "release" | "secrets">;
  /** The size of the database. */
  readonly bytes: number;
  readonly runtime: Pick<
    BackupCalls<E, R>,
    "about" | "listFiles" | "readFile" | "copyDatabase" | "dropCopy"
  >;
}

/** Above this many seconds, somebody should choose a quiet hour. */
const longPause = 10;

/**
 * How long visitors and staff wait while the site's object writes a copy of a database of this size
 * into the bucket. Measured on 26 Dec 2026 with 200 MB: about a second for each 4 MB.
 */
export function pauseOf({ bytes }: Pick<SiteToBackUp<never, never>, "bytes">) {
  const seconds = Math.ceil(1 + bytes / 4_000_000);
  return { seconds, isLong: seconds > longPause };
}

const ownNames = (names: readonly string[]) => names.filter((name) => !isOwnSecret(name));

export const openToBackUp = Effect.fn("openToBackUp")(function* (name: string) {
  const { site, runtime, bucket, release } = yield* lookAtLiveSite(name);
  const { id: account } = yield* Account;
  const live = (yield* openRuntime(runtime, bucket))();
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
    bytes: yield* live.databaseSize,
    runtime: live,
  };
});

/** Copies the data of a live site into a folder on this computer. */
export const backUp = Effect.fn("backUp")(
  function* <E extends KnownError, R>(site: SiteToBackUp<E, R>, folder: string) {
    const { version, migrations, rules } = yield* site.runtime.about;
    const at = yield* openFolder(folder);
    yield* claimFolder(at, site.from);
    const report = yield* Progress;

    // Before the rows, because a file can be deleted soon after they are copied.
    yield* report("Downloading files");
    yield* downloadFiles(at, site.runtime, yield* site.runtime.listFiles);

    const unfinished = `${at.database}.part`;
    const id = randomUUID();
    yield* report("The site copies its database, and waits meanwhile");
    const { takenAt, key } = yield* site.runtime.copyDatabase;
    yield* report("The site goes on. Downloading the records");
    const sql = `${unfinished}.sql`;
    yield* site.runtime
      .readFile(key, sql)
      .pipe(Effect.ensuring(Effect.ignore(site.runtime.dropCopy(key))));
    yield* loadExport(sql, unfinished);
    yield* (yield* FileSystem.FileSystem).remove(sql);
    const { wanted, definition } = yield* Effect.sync(() => {
      const copy = new DatabaseSync(unfinished);
      // What is deleted here must not stay in the file.
      copy.exec("PRAGMA secure_delete = ON");
      for (const table of rules.without) copy.exec(`DELETE FROM ${quoted(table)}`);
      for (const sql of [...rules.afterwards, ...rules.withoutKey])
        copy.exec(sql.replaceAll("$moment", String(takenAt)));
      copy.prepare("INSERT INTO pakshi_restores VALUES (?, ?, 0)").run(id, takenAt);
      const found = rules.files.flatMap((sql) => copy.prepare(sql).all());
      const stored = copy
        .prepare("SELECT definition FROM pakshi_releases WHERE number = ?")
        .get(site.from.release);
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
