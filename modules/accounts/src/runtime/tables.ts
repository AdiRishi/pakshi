import type { Migrations } from "@repo/runtime";

export const migrations: Migrations = [
  [
    /* `fields` holds the site's own fields as JSON. The email is in lower case. */
    `CREATE TABLE accounts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT,
      fields TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT`,
    /* Of every secret in a cookie only the hash is here, so nobody can sign in with a copy. */
    `CREATE TABLE accounts_sessions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      signed_in_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_sessions_of ON accounts_sessions (account_id)`,
    `CREATE INDEX accounts_sessions_expire ON accounts_sessions (expires_at)`,
    /* Somebody who is signing in. Only the browser that started has the secret behind the ID. */
    `CREATE TABLE accounts_sign_ins (
      id TEXT PRIMARY KEY, email TEXT, code TEXT, tries INTEGER NOT NULL DEFAULT 0,
      proven INTEGER NOT NULL DEFAULT 0 CHECK (proven IN (0, 1)),
      return_to TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_sign_ins_expire ON accounts_sign_ins (expires_at)`,
    `CREATE INDEX accounts_sign_ins_of ON accounts_sign_ins (email)`,
    /* What is counted is stored as a hash, because it names people and their networks. */
    `CREATE TABLE accounts_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX accounts_limits_until ON accounts_limits (until)`,
  ],
];
