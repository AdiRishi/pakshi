import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* Better Auth reads and writes these five by itself, so their columns have its names. A test
       compares them with what it expects. */
    `CREATE TABLE staff_users (
      id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL,
      role TEXT NOT NULL,
      getsEmails INTEGER NOT NULL, language TEXT CHECK (language IN ('en', 'fr')),
      twoFactorEnabled INTEGER)`,
    `CREATE TABLE staff_sessions (
      id TEXT NOT NULL PRIMARY KEY, expiresAt DATE NOT NULL, token TEXT NOT NULL UNIQUE,
      createdAt DATE NOT NULL, updatedAt DATE NOT NULL, ipAddress TEXT, userAgent TEXT,
      userId TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      forDeveloper INTEGER NOT NULL)`,
    `CREATE INDEX staff_sessions_userId_idx ON staff_sessions (userId)`,
    `CREATE TABLE staff_accounts (
      id TEXT NOT NULL PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt DATE,
      refreshTokenExpiresAt DATE, scope TEXT, password TEXT,
      createdAt DATE NOT NULL, updatedAt DATE NOT NULL)`,
    `CREATE INDEX staff_accounts_userId_idx ON staff_accounts (userId)`,
    `CREATE TABLE staff_verifications (
      id TEXT NOT NULL PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
      expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL)`,
    `CREATE INDEX staff_verifications_identifier_idx ON staff_verifications (identifier)`,
    `CREATE TABLE staff_authenticators (
      id TEXT NOT NULL PRIMARY KEY, secret TEXT NOT NULL, backupCodes TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      verified INTEGER, failedVerificationCount INTEGER, lockedUntil DATE)`,
    `CREATE INDEX staff_authenticators_secret_idx ON staff_authenticators (secret)`,
    `CREATE INDEX staff_authenticators_userId_idx ON staff_authenticators (userId)`,

    /* An invitation ends with whoever sent it. Those from the command line have no sender. */
    `CREATE TABLE staff_invitations (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL, invited_by TEXT REFERENCES staff_users (id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX staff_invitations_by ON staff_invitations (invited_by)`,
    `CREATE TABLE staff_password_links (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX staff_password_links_for ON staff_password_links (user_id)`,

    /* Wrong codes from the authenticator app since the last right one, and right ones that can't be
       used again. */
    `CREATE TABLE staff_code_attempts (
      user_id TEXT PRIMARY KEY REFERENCES staff_users (id) ON DELETE CASCADE,
      wrong INTEGER NOT NULL, locked_until INTEGER) STRICT, WITHOUT ROWID`,
    `CREATE TABLE staff_used_codes (
      user_id TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE, code TEXT NOT NULL,
      until INTEGER NOT NULL, PRIMARY KEY (user_id, code)) STRICT, WITHOUT ROWID`,

    /* Only the roles that an owner made, changed or deleted. The others are in code. "lost" is what a
       release took from the role, because the site no longer had it. */
    `CREATE TABLE staff_roles (id TEXT PRIMARY KEY, label TEXT NOT NULL, can TEXT, lost TEXT)
      STRICT, WITHOUT ROWID`,

    /* The views that the team has saved, by the list that they belong to. */
    `CREATE TABLE staff_views (
      id TEXT PRIMARY KEY, operation TEXT NOT NULL, collection TEXT, name TEXT NOT NULL,
      asked TEXT NOT NULL, view TEXT NOT NULL, names TEXT NOT NULL, is_counted INTEGER NOT NULL,
      changed_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX staff_views_of ON staff_views (operation, collection)`,

    /* What somebody does to many at once, for a day. The items are those that they chose, in the
       order of the list, each with the version that it had then. */
    `CREATE TABLE staff_work (
      id TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      operation TEXT NOT NULL, input TEXT NOT NULL, began_at INTEGER NOT NULL,
      added INTEGER NOT NULL DEFAULT 0,
      code_session TEXT, code_until INTEGER) STRICT`,
    `CREATE INDEX staff_work_by ON staff_work (staff_id)`,
    `CREATE TABLE staff_work_items (
      number INTEGER PRIMARY KEY,
      work_id TEXT NOT NULL REFERENCES staff_work (id) ON DELETE CASCADE, thing_id TEXT NOT NULL,
      version TEXT, is_listed INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'waiting',
      done_by TEXT, name TEXT, message TEXT,
      is_halfway INTEGER NOT NULL DEFAULT 0) STRICT`,
    `CREATE INDEX staff_work_items_state ON staff_work_items (work_id, state)`,
  ],
];
