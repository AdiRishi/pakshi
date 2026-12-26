import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /*
     * Everybody whom the site knows, also somebody who only ordered. Those with `may_sign_in` have an
     * account. `email_proven` says that they have read an email there, and `joined_at` when they first
     * signed in. The email is in lower case, and `fields` holds the site's own fields as JSON.
     */
    `CREATE TABLE accounts (
      id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT, phone TEXT, language TEXT,
      fields TEXT NOT NULL,
      email_proven INTEGER NOT NULL DEFAULT 0 CHECK (email_proven IN (0, 1)),
      may_sign_in INTEGER NOT NULL DEFAULT 0 CHECK (may_sign_in IN (0, 1)),
      created_at INTEGER NOT NULL, joined_at INTEGER,
      CHECK (may_sign_in = 0 OR email IS NOT NULL)) STRICT`,
    `CREATE INDEX accounts_newest ON accounts (created_at, id)`,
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
  ],
];
