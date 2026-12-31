import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* Emails that may not be sent a second time. Those with a name of their own are never
       forgotten, and only the hash of that is here, because it can have a person in it. */
    `CREATE TABLE email_once (key TEXT PRIMARY KEY, communication TEXT NOT NULL,
      forget_at INTEGER, destination TEXT) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_once_forget_at ON email_once (forget_at) WHERE forget_at IS NOT NULL`,
    `CREATE TABLE email_deliveries (
      sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, communication TEXT NOT NULL,
      job TEXT NOT NULL, template TEXT, language TEXT, test INTEGER NOT NULL,
      queued_at INTEGER NOT NULL, skipped_at INTEGER, brand TEXT NOT NULL) STRICT`,
    `CREATE INDEX email_deliveries_time ON email_deliveries (queued_at, sequence)`,
    `CREATE INDEX email_deliveries_template ON email_deliveries (template, queued_at, sequence)`,
    `CREATE INDEX email_deliveries_communication ON email_deliveries (communication, queued_at, sequence)`,
    `CREATE TABLE email_sources (
      delivery TEXT PRIMARY KEY REFERENCES email_deliveries (id) ON DELETE CASCADE,
      collection TEXT NOT NULL, record TEXT NOT NULL, field TEXT) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_sources_record ON email_sources (collection, record)`,
    `CREATE TABLE email_attempts (
      number INTEGER PRIMARY KEY, delivery TEXT NOT NULL REFERENCES email_deliveries (id) ON DELETE CASCADE,
      sender TEXT NOT NULL, updated_at INTEGER NOT NULL, state TEXT NOT NULL,
      provider_id TEXT, missing_files INTEGER NOT NULL, trouble TEXT, says TEXT) STRICT`,
    `CREATE INDEX email_attempts_delivery ON email_attempts (delivery, number)`,
    `CREATE INDEX email_attempts_sender ON email_attempts (sender, updated_at)`,
    /* A missing regional text inherits the base language. An empty one uses the template default. */
    `CREATE TABLE email_texts (
      email TEXT NOT NULL, language TEXT NOT NULL, place TEXT NOT NULL, text TEXT NOT NULL,
      PRIMARY KEY (email, language, place)) STRICT, WITHOUT ROWID`,
    /* Files knows it as well. Here is which one it is. */
    `CREATE TABLE email_logo (
      one INTEGER PRIMARY KEY CHECK (one = 1), file TEXT NOT NULL REFERENCES files (id)) STRICT`,
  ],
];

/** For a Runtime that simulates: what the site would have sent. */
export const simulatedEmailMigrations: Migrations = [
  [`CREATE TABLE email_simulated (number INTEGER PRIMARY KEY, email TEXT NOT NULL) STRICT`],
];
