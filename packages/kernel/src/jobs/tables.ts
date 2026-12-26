import { timeOfCopy } from "@repo/module/host";
import type { Migrations, Module } from "@repo/module/runtime";

export const jobMigrations: Migrations = [
  [
    /* Work for later, until it succeeded. `due_at` is when somebody has to look at it next. While it
       runs, that is the time until which its run is believed, so one whose object ended comes due by
       itself. See `takeJobs` for one that `was_cut_off`. One that is saved again gets another
       `revision`. A secret payload is locked with the site's own key, and `payload` is what staff may
       see of it. `release` saved it at `saved_at`: see `releaseOf`. */
    `CREATE TABLE pakshi_jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      secret TEXT, due_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      revision TEXT NOT NULL, is_running INTEGER NOT NULL DEFAULT 0,
      was_cut_off INTEGER NOT NULL DEFAULT 0, release INTEGER, saved_at INTEGER) STRICT`,
    `CREATE INDEX pakshi_jobs_due ON pakshi_jobs (due_at)`,
    `CREATE INDEX pakshi_jobs_running ON pakshi_jobs (is_running) WHERE is_running = 1`,
    `CREATE INDEX pakshi_jobs_to_services
      ON pakshi_jobs (payload ->> 'webhook', is_running DESC, due_at) WHERE name = 'webhooks.send'`,
    /* A job that failed at least once and hasn't succeeded since. `says` tells staff why, if the
       job knows, and `request` finds its lines in the log. Without `can_run_again`, staff can only
       dismiss it. Once somebody is erased, `is_forgotten` says that nothing is known of it any more. */
    `CREATE TABLE pakshi_jobs_failed (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL,
      can_run_again INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('retrying', 'failed')),
      attempts INTEGER NOT NULL, error TEXT NOT NULL, says TEXT, request TEXT,
      failed_at INTEGER NOT NULL, is_forgotten INTEGER NOT NULL DEFAULT 0,
      release INTEGER, saved_at INTEGER) STRICT`,
    `CREATE INDEX pakshi_jobs_failed_at ON pakshi_jobs_failed (failed_at)`,
    // When staff last got an email about each kind of problem.
    `CREATE TABLE pakshi_problems_told (
      kind TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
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
      `DELETE FROM pakshi_jobs WHERE due_at <= ${timeOfCopy} OR attempts > 0`,
      // Nobody tries these again, so staff have to look.
      `UPDATE pakshi_jobs_failed SET status = 'failed',
        failed_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE status = 'retrying'`,
    ],
    withoutKey: ["DELETE FROM pakshi_jobs WHERE secret IS NOT NULL"],
  },
};
