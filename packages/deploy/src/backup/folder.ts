import { Migrations } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { FolderRefused } from "./errors.ts";

/** `backup.json`, which is written last. Without it a folder is no backup yet. */
export const Backup = Schema.Struct({
  format: Schema.Literal(1),
  id: Schema.String,
  account: Schema.String,
  site: Schema.String,
  /** The moment that the backup shows. */
  takenAt: Schema.Int,
  runtime: Schema.String,
  migrations: Migrations,
  /** Removed modules leave tables behind, but restoring the site does not need their code. */
  requiredModules: Schema.Array(Schema.String),
  release: Schema.Int,
  /** Only the names. Their values aren't in the backup. */
  secrets: Schema.Struct({
    site: Schema.Array(Schema.String),
    runtime: Schema.Array(Schema.String),
  }),
  files: Schema.Int,
  missing: Schema.Array(Schema.String),
  erasedFiles: Schema.Array(Schema.String),
  source: Schema.NullOr(Schema.String),
  hasPeople: Schema.Boolean,
  /** Cloudflare keeps the runs of these, and gives nobody a copy. */
  workflows: Schema.Array(Schema.String),
});
export type Backup = typeof Backup.Type;
const BackupFile = Schema.fromJsonString(Backup);

/** Where the parts of a backup are in its folder. */
export const openFolder = Effect.fnUntraced(function* (folder: string) {
  const path = yield* Path.Path;
  return {
    folder,
    about: path.join(folder, "backup.json"),
    database: path.join(folder, "database.sqlite"),
    files: path.join(folder, "files"),
    /** A key can have slashes, and a file's name can't. */
    fileOf: (key: string) => path.join(folder, "files", encodeURIComponent(key)),
  };
});
export type BackupFolder = Effect.Success<ReturnType<typeof openFolder>>;

const readAbout = Effect.fnUntraced(function* ({ folder, about }: BackupFolder) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(about))) return null;
  return yield* fs.readFileString(about).pipe(
    Effect.flatMap(Schema.decodeEffect(BackupFile)),
    Effect.catchTag("SchemaError", () =>
      Effect.fail(
        new FolderRefused({
          folder,
          detail: "has a backup.json that this version of Pakshi can't read.",
        }),
      ),
    ),
  );
});

export const readBackup = Effect.fnUntraced(function* (at: BackupFolder) {
  const found = yield* readAbout(at);
  if (found) return found;
  return yield* new FolderRefused({
    folder: at.folder,
    detail: "has no complete backup in it, because backup.json isn't there.",
  });
});

/** Makes the folder, or takes one with an earlier backup of the same site. */
export const claimFolder = Effect.fnUntraced(function* (
  target: BackupFolder,
  { account, site }: Pick<Backup, "account" | "site">,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const found = yield* readAbout(target);
  if (found && (found.account !== account || found.site !== site))
    return yield* new FolderRefused({
      folder: target.folder,
      detail: `has a backup of another site, ${found.site}.`,
    });
  if (found) {
    const known = new Set([
      ".gitignore",
      "files",
      "database.sqlite",
      "backup.json",
      "backup.json.part",
    ]);
    if ((yield* fs.readDirectory(target.folder)).some((name) => !known.has(name)))
      return yield* new FolderRefused({ folder: target.folder, detail: "has other files in it." });
  }
  const stage = found
    ? yield* fs.makeTempDirectoryScoped({
        directory: path.dirname(path.resolve(target.folder)),
        prefix: ".pakshi-",
      })
    : null;
  const at = stage ? yield* openFolder(path.join(stage, "next")) : target;
  const marker = `${at.about}.part`;
  const isOurs = found !== null || (yield* fs.exists(marker));
  if (!isOurs && (yield* fs.exists(at.folder)) && (yield* fs.readDirectory(at.folder)).length)
    return yield* new FolderRefused({ folder: at.folder, detail: "has other files in it." });
  yield* fs.makeDirectory(at.files, { recursive: true });
  yield* fs.chmod(at.folder, 0o700);
  // It has everybody's data, and could be in the folder of a site whose source is saved.
  yield* fs.writeFileString(path.join(at.folder, ".gitignore"), "*\n");
  // From now on the folder is known as one that a backup started in.
  yield* fs.writeFileString(marker, "", { mode: 0o600 });
  return at;
});

export const finishBackup = Effect.fnUntraced(function* (
  at: BackupFolder,
  backup: Backup,
  target: BackupFolder,
) {
  const fs = yield* FileSystem.FileSystem;
  const marker = `${at.about}.part`;
  const text = yield* Effect.orDie(Schema.encodeEffect(BackupFile)(backup));
  yield* fs.writeFileString(marker, `${JSON.stringify(JSON.parse(text), null, 2)}\n`, {
    mode: 0o600,
  });
  yield* fs.rename(`${at.database}.part`, at.database);
  yield* fs.rename(marker, at.about);
  if (target.folder === at.folder) return;
  const old = (yield* Path.Path).resolve(target.folder) + ".previous-" + backup.id;
  yield* Effect.uninterruptible(
    Effect.gen(function* () {
      yield* fs.rename(target.folder, old);
      yield* fs
        .rename(at.folder, target.folder)
        .pipe(Effect.onError(() => Effect.orDie(fs.rename(old, target.folder))));
      yield* fs.remove(old, { recursive: true });
    }),
  );
});
