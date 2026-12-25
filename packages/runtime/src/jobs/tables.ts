import type { Migrations } from "../database/migrations.ts";

export const jobMigrations: Migrations = [
  [
    /* A job that was saved together with a change, until the queue has it. */
    `CREATE TABLE pakshi_jobs_saved (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      due_at INTEGER NOT NULL, revision TEXT NOT NULL) STRICT`,
    `CREATE INDEX pakshi_jobs_saved_due ON pakshi_jobs_saved (due_at)`,
    /* A job that failed at least once and hasn't succeeded since. */
    `CREATE TABLE pakshi_jobs_failed (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('retrying', 'failed')),
      attempts INTEGER NOT NULL, error TEXT NOT NULL, failed_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX pakshi_jobs_failed_at ON pakshi_jobs_failed (failed_at)`,
    `CREATE TABLE pakshi_schedules (
      name TEXT PRIMARY KEY, cron TEXT NOT NULL,
      next_at INTEGER NOT NULL, last_at INTEGER) STRICT`,
  ],
];
