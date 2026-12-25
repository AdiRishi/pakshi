import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* Emails that may not be sent a second time. Those with a name of their own are never forgotten. */
    `CREATE TABLE email_once (key TEXT PRIMARY KEY, forget_at INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_once_forget_at ON email_once (forget_at) WHERE forget_at IS NOT NULL`,
    /* Jobs that are done, because the queue can bring one twice. */
    `CREATE TABLE email_sent (id TEXT PRIMARY KEY, sent_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_sent_at ON email_sent (sent_at)`,
  ],
];

/** For a Runtime that simulates: what the site would have sent. */
export const simulatedEmailMigrations: Migrations = [
  [`CREATE TABLE email_simulated (number INTEGER PRIMARY KEY, email TEXT NOT NULL) STRICT`],
];
