import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const job = {
  id: text("id").primaryKey(),
  module: text("module").notNull(),
  name: text("name").notNull(),
  /** JSON. Drizzle's own JSON column cannot hold the payload `null`. */
  payload: text("payload").notNull(),
};

/**
 * Jobs committed with the change they follow. The minute check sends a row that is due, and
 * the row goes once the queue has accepted it.
 */
export const saved = sqliteTable("jobs_saved", {
  ...job,
  dueAt: text("due_at").notNull(),
  /** Changes each time the job is saved, so sending one copy never deletes a newer one. */
  revision: text("revision").notNull(),
  /** Tells which of two saves is the later one, after both have been sent. */
  savedAt: text("saved_at").notNull(),
});

/** Jobs that failed. The queue still holds a `retrying` one. A `failed` one waits for staff. */
export const failures = sqliteTable("jobs_failures", {
  ...job,
  status: text("status", { enum: ["retrying", "failed"] }).notNull(),
  attempts: integer("attempts").notNull(),
  error: text("error").notNull(),
  failedAt: text("failed_at").notNull(),
});

/** When each schedule of the live release runs next. */
export const schedules = sqliteTable("jobs_schedules", {
  module: text("module").notNull(),
  name: text("name").notNull(),
  cron: text("cron").notNull(),
  timeZone: text("time_zone").notNull(),
  nextAt: text("next_at").notNull(),
  lastAt: text("last_at"),
});

export const migrations = [
  [
    `CREATE TABLE jobs_saved (
      id TEXT PRIMARY KEY, module TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL,
      due_at TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, saved_at TEXT NOT NULL
    ) STRICT`,
    "CREATE INDEX jobs_saved_due ON jobs_saved (due_at)",
    `CREATE TABLE jobs_failures (
      id TEXT PRIMARY KEY, module TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('retrying', 'failed')), attempts INTEGER NOT NULL,
      error TEXT NOT NULL, failed_at TEXT NOT NULL
    ) STRICT`,
    "CREATE INDEX jobs_failures_newest ON jobs_failures (failed_at DESC, id DESC)",
    "CREATE INDEX jobs_failures_waiting ON jobs_failures (module) WHERE status = 'failed'",
    `CREATE TABLE jobs_schedules (
      module TEXT NOT NULL, name TEXT NOT NULL, cron TEXT NOT NULL, time_zone TEXT NOT NULL,
      next_at TEXT NOT NULL, last_at TEXT, PRIMARY KEY (module, name)
    ) STRICT`,
  ],
] as const;
