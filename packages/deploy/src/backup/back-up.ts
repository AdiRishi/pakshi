import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import { Account } from "../cloudflare/account.ts";
import { askDatabase, readAs } from "../cloudflare/database.ts";
import { Progress } from "../progress.ts";
import { secretNames } from "../site/copy-version.ts";
import { lookAtLiveSite } from "../site/look.ts";
import { openRuntime, type RuntimeClient } from "../site/runtime-client.ts";
import { isOwnSecret } from "../site/runtime-version.ts";
import { copyDatabase } from "./copy-database.ts";
import { BackupFailed } from "./errors.ts";
import { type Backup, type BackupFolder, claimFolder, finishBackup, openFolder } from "./folder.ts";

const readFileRows = readAs(Schema.Tuple([Schema.String, Schema.Int]));
const WantedFiles = Schema.Array(Schema.Struct({ key: Schema.String, bytes: Schema.Int }));
type WantedFile = (typeof WantedFiles.Type)[number];

const InCopy = Schema.Struct({
  wanted: WantedFiles,
  definition: Schema.fromJsonString(SiteDefinitionSchema),
});

/** How many files travel at once. */
const atOnce = 8;

/**
 * Downloads the files that the folder doesn't have. A file never changes, so one of an earlier
 * backup, or of one that was stopped, is still right. Returns the keys that the bucket doesn't have.
 */
const downloadFiles = Effect.fnUntraced(function* (
  { fileOf }: BackupFolder,
  client: RuntimeClient,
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
      if (!(yield* client.readFile(key, fileOf(key)))) return [key];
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

/** Copies the data of a live site into a folder on this computer, while the site goes on. */
export const backUp = Effect.fn("backUp")(
  function* (name: string, folder: string) {
    const { id: account } = yield* Account;
    const { site, runtime, database, release } = yield* lookAtLiveSite(name);
    const client = (yield* openRuntime(runtime, database))(runtime.live);
    const { version, migrations, rules } = yield* client.about;
    const at = yield* openFolder(folder);
    yield* claimFolder(at, { account, site: name });
    const report = yield* Progress;
    const fs = yield* FileSystem.FileSystem;

    // Before the rows, because a file can be deleted soon after they are copied.
    yield* report("Downloading files");
    const now = yield* askDatabase(
      database,
      rules.files.map((sql) => ({ sql })),
    );
    const files = yield* readFileRows(now.flat());
    yield* downloadFiles(
      at,
      client,
      files.map(([key, bytes]) => ({ key, bytes })),
    );

    const unfinished = `${at.database}.part`;
    yield* fs.remove(unfinished, { force: true });
    yield* fs.writeFileString(unfinished, "", { mode: 0o600 });
    const id = randomUUID();
    const takenAt = yield* Effect.scoped(copyDatabase(database, unfinished, rules));
    const { wanted, definition } = yield* Effect.sync(() => {
      const copy = new DatabaseSync(unfinished);
      copy.prepare("INSERT INTO pakshi_restores VALUES (?, ?, 0)").run(id, takenAt);
      const found = rules.files.flatMap((sql) => copy.prepare(sql).all());
      const live = copy
        .prepare("SELECT definition FROM pakshi_releases WHERE number = ?")
        .get(release);
      copy.close();
      return { wanted: found, definition: live?.["definition"] };
    }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(InCopy)));
    yield* report("Downloading files that were new");
    const missing = yield* downloadFiles(at, client, wanted);
    yield* removeOthers(at, wanted);

    const backup: Backup = {
      format: 1,
      id,
      account,
      site: name,
      takenAt,
      runtime: version,
      migrations,
      release,
      secrets: {
        site: secretNames(site.live).filter((secret) => !isOwnSecret(secret)),
        runtime: secretNames(runtime.live).filter((secret) => !isOwnSecret(secret)),
      },
      files: wanted.length - missing.length,
      workflows: definition.handlers.workflows.map((workflow) => workflow.name),
    };
    yield* finishBackup(at, backup);
    return { ...backup, missingFiles: missing };
  },
  Effect.catchTags({
    PlatformError: ({ message }) => Effect.fail(new BackupFailed({ detail: `${message}.` })),
    SchemaError: Effect.die,
  }),
);
