import { createHash, hash } from "node:crypto";

import { Migrations } from "@repo/definition/deployment-api";
import { ownFolder } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { FolderRefused } from "./errors.ts";

const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const Bytes = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Contents = Schema.Struct({ bytes: Bytes, sha256: Sha256 });
export type Contents = typeof Contents.Type;

export const checksum = Effect.fnUntraced(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const digest = createHash("sha256");
  const bytes = yield* Stream.runFold(
    fs.stream(path),
    () => 0,
    (total, chunk) => {
      digest.update(chunk);
      return total + chunk.byteLength;
    },
  );
  return { bytes, sha256: digest.digest("hex") };
});

const FileKey = Schema.NonEmptyString.check(
  Schema.makeFilter(
    (key) => key !== "." && key !== ".." && key.isWellFormed() && !key.startsWith(ownFolder),
  ),
);

const WantedFile = Schema.Struct({ key: FileKey, bytes: Bytes });
export const WantedFiles = Schema.Array(WantedFile).check(
  Schema.makeFilter((files) => new Set(files.map(({ key }) => key)).size === files.length),
);
export type WantedFiles = typeof WantedFiles.Type;

/** `backup.json`, which is written last. Without it a folder is no backup yet. */
const Manifest = Schema.Struct({
  format: Schema.Literal(2),
  id: Schema.String.check(Schema.isUUID()),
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
  database: Contents,
  files: Schema.Array(Schema.Struct({ ...WantedFile.fields, sha256: Sha256 })),
  missing: Schema.Array(FileKey),
  erasedFiles: Schema.Array(FileKey),
  source: Schema.NullOr(Schema.String),
  hasPeople: Schema.Boolean,
  /** Cloudflare keeps the runs of these, and gives nobody a copy. */
  workflows: Schema.Array(Schema.String),
});
export type Manifest = typeof Manifest.Type;
const BackupFile = Schema.fromJsonString(Schema.Struct({ ...Manifest.fields, sha256: Sha256 }));

export function splitManifest({ files, database, ...about }: Manifest) {
  return { about: { ...about, files: files.length }, files, database };
}
export type Backup = ReturnType<typeof splitManifest>["about"];

const digestOf = (manifest: Manifest) => hash("sha256", JSON.stringify(manifest));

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
  const { sha256, ...manifest } = yield* fs.readFileString(about).pipe(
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
  const keys = [
    ...manifest.files.map(({ key }) => key),
    ...manifest.missing,
    ...manifest.erasedFiles,
  ];
  if (digestOf(manifest) !== sha256 || new Set(keys).size !== keys.length)
    return yield* new FolderRefused({
      folder,
      detail: "has a damaged backup.json. Make a new backup in another folder.",
    });
  return { ...splitManifest(manifest), sha256 };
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
  if (found && (found.about.account !== account || found.about.site !== site))
    return yield* new FolderRefused({
      folder: target.folder,
      detail: `has a backup of another site, ${found.about.site}.`,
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
  backup: Manifest,
  target: BackupFolder,
) {
  const fs = yield* FileSystem.FileSystem;
  const marker = `${at.about}.part`;
  const manifest = yield* Effect.orDie(Schema.encodeEffect(Manifest)(backup));
  const text = JSON.stringify({ ...manifest, sha256: digestOf(manifest) }, null, 2);
  yield* fs.writeFileString(marker, `${text}\n`, {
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
