import type { Migrations, Module } from "@repo/module/runtime";

export const jobMigrations: Migrations = [
  [
    /* Work for later, until it succeeded. `runner` is the life of the site's object in which it runs
       now. One that is saved again gets another `revision`. The payload of a secret one is only in
       the object's memory, and here is what staff may see of it. */
    `CREATE TABLE pakshi_jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      is_secret INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, revision TEXT NOT NULL, runner TEXT) STRICT`,
    `CREATE INDEX pakshi_jobs_due ON pakshi_jobs (due_at) WHERE runner IS NULL`,
    /* A job that failed at least once and hasn't succeeded since. `says` tells staff why, if the
       job knows, and `request` finds its lines in the log. Without `can_run_again`, staff can only
       dismiss it. */
    `CREATE TABLE pakshi_jobs_failed (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      can_run_again INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('retrying', 'failed')),
      attempts INTEGER NOT NULL, error TEXT NOT NULL, says TEXT, request TEXT,
      failed_at INTEGER NOT NULL) STRICT`,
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
      `DELETE FROM pakshi_jobs WHERE due_at <= $moment OR attempts > 0`,
      // Nobody tries these again, so staff have to look.
      `UPDATE pakshi_jobs_failed SET status = 'failed' WHERE status = 'retrying'`,
    ],
  },
};
