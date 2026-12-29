import { timeOfCopy } from "@repo/module/host";
import type { Migrations, Module } from "@repo/module/runtime";

export const jobMigrations: Migrations = [
  [
    `CREATE TABLE pakshi_jobs (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL CHECK (json_valid(payload)),
      payload_version TEXT NOT NULL CHECK (length(payload_version) > 0),
      secret TEXT, revision TEXT NOT NULL, release INTEGER, saved_at INTEGER,
      state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'running', 'blocked_release')),
      due_at INTEGER, lease_until INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
      failures INTEGER NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND attempts),
      was_cut_off INTEGER NOT NULL DEFAULT 0 CHECK (was_cut_off IN (0, 1)),
      CHECK ((state = 'waiting') = (due_at IS NOT NULL)),
      CHECK ((state = 'running') = (lease_until IS NOT NULL)),
      CHECK (state <> 'running' OR attempts > 0),
      CHECK (state <> 'blocked_release' OR release IS NOT NULL)) STRICT`,
    `CREATE INDEX pakshi_jobs_due ON pakshi_jobs (due_at) WHERE due_at IS NOT NULL`,
    `CREATE INDEX pakshi_jobs_running ON pakshi_jobs (lease_until) WHERE state = 'running'`,
    `CREATE INDEX pakshi_jobs_secret ON pakshi_jobs (due_at)
      WHERE state = 'waiting' AND secret IS NOT NULL`,
    `CREATE INDEX pakshi_jobs_site ON pakshi_jobs (due_at)
      WHERE state = 'waiting' AND secret IS NULL AND name = 'site.run'`,
    `CREATE INDEX pakshi_jobs_internal ON pakshi_jobs (was_cut_off, due_at)
      WHERE state = 'waiting' AND secret IS NULL AND name <> 'site.run' AND name <> 'webhooks.send'`,
    `CREATE INDEX pakshi_jobs_to_services
      ON pakshi_jobs (CAST(payload ->> 'webhook' AS TEXT), due_at)
      WHERE name = 'webhooks.send' AND state <> 'blocked_release'`,
    `CREATE TABLE pakshi_jobs_failed (
      id TEXT PRIMARY KEY, revision TEXT NOT NULL, name TEXT NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      payload_version TEXT NOT NULL CHECK (length(payload_version) > 0),
      can_run_again INTEGER NOT NULL CHECK (can_run_again IN (0, 1)),
      status TEXT NOT NULL CHECK (status IN ('retrying', 'failed', 'unconfirmed')),
      attempts INTEGER NOT NULL CHECK (attempts > 0 OR (attempts = 0 AND status = 'unconfirmed')),
      error TEXT NOT NULL, says TEXT, request TEXT,
      failed_at INTEGER NOT NULL, is_forgotten INTEGER NOT NULL DEFAULT 0 CHECK (is_forgotten IN (0, 1)),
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
      // The source may have delivered even a staff retry that still needed validation at the snapshot.
      `INSERT OR REPLACE INTO pakshi_jobs_failed
        (id, revision, name, payload, payload_version, can_run_again, status, attempts, error, failed_at, release, saved_at)
        SELECT j.id, j.revision, j.name, j.payload, j.payload_version, 1, 'unconfirmed', j.attempts,
          'Webhook outcome unknown after restore', CAST(unixepoch('subsec') * 1000 AS INTEGER),
          j.release, coalesce(i.received_at, j.saved_at)
        FROM pakshi_jobs j LEFT JOIN pakshi_incoming i ON i.job_id = j.id
        WHERE i.job_id IS NOT NULL OR (j.name = 'site.run' AND j.payload ->> 'handler' GLOB 'webhook:*')`,
      `DELETE FROM pakshi_jobs WHERE id IN (SELECT id FROM pakshi_jobs_failed WHERE status = 'unconfirmed')`,
      // The site itself was doing these. What was planned for later still has to happen.
      `DELETE FROM pakshi_jobs WHERE state <> 'blocked_release'
        AND (due_at <= ${timeOfCopy} OR attempts > 0)`,
      // Nobody tries these again, so staff have to look.
      `UPDATE pakshi_jobs_failed SET status = 'failed',
        failed_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE status = 'retrying'`,
    ],
    withoutKey: ["DELETE FROM pakshi_jobs WHERE secret IS NOT NULL"],
  },
};
