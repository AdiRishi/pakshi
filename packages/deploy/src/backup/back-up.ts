import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import type { BackupRules } from "@repo/definition/deployment-api";
import { exportWaitSeconds } from "@repo/definition/hosting";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { Account } from "../cloudflare/account.ts";
import { readDatabaseSize } from "../cloudflare/database.ts";
import { Progress } from "../progress.ts";
import { type BackupCalls, openRuntime } from "../site/asking/runtime-client.ts";
import { lookAtLiveSite } from "../site/finding/look.ts";
import { isOwnSecret } from "../site/versions/bindings.ts";
import { secretNames } from "../site/versions/copy-version.ts";
import { BackupFailed, type KnownError } from "./errors.ts";
import { type Backup, type BackupFolder, claimFolder, finishBackup, openFolder } from "./folder.ts";
import { loadExport } from "./load-export.ts";
import { exportNow, listFiles, WantedFile } from "./read-database.ts";
import { quoted } from "./tables.ts";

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
  readonly runtime: Pick<BackupCalls<E, R>, "about" | "readFile">;
  readonly listFiles: (rules: BackupRules) => Effect.Effect<readonly WantedFile[], E, R>;
  /** Stops the site while Cloudflare copies its database. */
  readonly exportNow: Effect.Effect<{ readonly takenAt: number; readonly address: string }, E, R>;
}

/** How long visitors wait while Cloudflare exports a database of this size. */
export function pauseOf({ bytes }: Pick<SiteToBackUp<never, never>, "bytes">) {
  // Measured on 25 Dec 2026 with 5 to 310 MB: up to four seconds, and one for each 10 to 20 MB.
  const seconds = Math.ceil(4 + bytes / 10_000_000);
  return { seconds, showsErrors: seconds > exportWaitSeconds };
}

const ownNames = (names: readonly string[]) => names.filter((name) => !isOwnSecret(name));

export const openToBackUp = Effect.fn("openToBackUp")(function* (name: string) {
  const { site, runtime, database, release } = yield* lookAtLiveSite(name);
  const { id: account } = yield* Account;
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
    bytes: yield* readDatabaseSize(database),
    runtime: (yield* openRuntime(runtime, database))(runtime.live),
    listFiles: (rules: BackupRules) => listFiles(database, rules),
    exportNow: exportNow(database),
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
    yield* downloadFiles(at, site.runtime, yield* site.listFiles(rules));

    const unfinished = `${at.database}.part`;
    const id = randomUUID();
    yield* report("Cloudflare exports the database, and the site waits");
    const { takenAt, address } = yield* site.exportNow;
    yield* report("The site goes on. Downloading the records");
    yield* loadExport(address, unfinished);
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
