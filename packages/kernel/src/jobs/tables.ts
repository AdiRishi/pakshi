import { sweepAfter, timeOfCopy } from "@repo/module/host";
import type { Migrations, Module } from "@repo/module/runtime";

export const jobMigrations: Migrations = [
  [
    /* A job that was saved together with a change, until the queue has it. */
    `CREATE TABLE pakshi_jobs_saved (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      due_at INTEGER NOT NULL, revision TEXT NOT NULL) STRICT`,
    `CREATE INDEX pakshi_jobs_saved_due ON pakshi_jobs_saved (due_at)`,
    /* A job that failed at least once and hasn't succeeded since. `says` tells staff why, if the
       job knows, and `request` finds its lines in the log. Without `can_run_again`, staff can only
       dismiss it. Once somebody is erased, `is_forgotten` says that nothing is known of it any more. */
    `CREATE TABLE pakshi_jobs_failed (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      can_run_again INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('retrying', 'failed')),
      attempts INTEGER NOT NULL, error TEXT NOT NULL, says TEXT, request TEXT,
      failed_at INTEGER NOT NULL, is_forgotten INTEGER NOT NULL DEFAULT 0) STRICT`,
    `CREATE INDEX pakshi_jobs_failed_at ON pakshi_jobs_failed (failed_at)`,
    `CREATE TABLE pakshi_schedules (
      name TEXT PRIMARY KEY, cron TEXT NOT NULL,
      next_at INTEGER NOT NULL, last_at INTEGER) STRICT`,
  ],
];

export const jobsModule: Module = {
  id: "jobs",
  migrations: jobMigrations,
  backup: {
    // The clock makes them again. A job of the site that was due meanwhile doesn't run.
    without: ["pakshi_schedules"],
    afterwards: [
      // The site itself was doing these. What was planned for later still has to happen.
      `DELETE FROM pakshi_jobs_saved WHERE due_at <= ${timeOfCopy} + ${sweepAfter}`,
      // The queue isn't in the copy, so nobody brings them again, and staff have to look.
      `UPDATE pakshi_jobs_failed SET status = 'failed' WHERE status = 'retrying'`,
    ],
  },
};
