import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* Emails that may not be sent a second time. Those with a name of their own are never
       forgotten, and only the hash of that is here, because it can have a person in it. */
    `CREATE TABLE email_once (key TEXT PRIMARY KEY, forget_at INTEGER, destination TEXT) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_once_forget_at ON email_once (forget_at) WHERE forget_at IS NOT NULL`,
    /* Jobs that are done, because one can run twice. */
    `CREATE TABLE email_sent (id TEXT PRIMARY KEY, sent_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX email_sent_at ON email_sent (sent_at)`,
    /* How the last email went, for the page that says whether emails work. It says nothing about
       another "address", when a release changes that. "says" never names its
       reader. A refusal of the sender stays until an email goes out. */
    `CREATE TABLE email_last (
      one INTEGER PRIMARY KEY CHECK (one = 1), address TEXT NOT NULL, sent_at INTEGER,
      trouble TEXT CHECK (trouble IN ('sender', 'reader', 'service')), says TEXT) STRICT`,
    /* What staff say in place of Pakshi's own sentences. Whatever isn't here follows Pakshi. */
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
