import {
  askDatabase,
  type DatabaseStatement,
  exportNow,
  listFiles,
  readDatabaseSize,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { openLive } from "./live-runtime.ts";
import { Refused } from "./outcome.ts";
import { DatabaseIds, findDatabases, type Project } from "./platform.ts";
import { listSecrets } from "./secrets.ts";

// The parts of a backup and a restore for which somebody has to reach the project's database, which
// needs the platform's token. The rest is between a command and the project's Runtime.

/** What a command has to know before it copies a project. This changes nothing. */
export const planBackup = Effect.fn("planBackup")(function* (project: Project) {
  const { site, database } = yield* openLive(project);
  if (!site)
    return yield* new Refused({ reason: `${project.name} isn't online, so it can't be copied.` });
  return {
    release: site.release,
    bytes: yield* readDatabaseSize(database),
    /** Only their names. */
    secrets: yield* listSecrets(project),
  };
});

/** The files that the project's records name. */
export const listBackupFiles = Effect.fn("listBackupFiles")(function* (project: Project) {
  const { database, runtime } = yield* openLive(project);
  const { rules } = yield* runtime.about;
  return { files: yield* listFiles(database, rules) };
});

/** Copies the database to an address that works for an hour. The project waits while this runs. */
export const exportDatabase = Effect.fn("exportDatabase")(function* (project: Project) {
  const { database } = yield* openLive(project);
  return yield* exportNow(database);
});

/** Runs statements in the database of a project that is wanted as `restoring`. */
export const fillDatabase = Effect.fn("fillDatabase")(function* (
  project: Project,
  statements: readonly DatabaseStatement[],
) {
  const ids = yield* DatabaseIds;
  // It never changes, and a restore has a step each second.
  const database = ids.get(project.id) ?? (yield* findDatabases(project)).database;
  if (database === null)
    return yield* new Refused({ reason: `${project.name} has no database yet.` });
  ids.set(project.id, database);
  return { rows: yield* askDatabase(database, statements) };
});
