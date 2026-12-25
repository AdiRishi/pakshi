import type { Migrations } from "@repo/runtime";

export const migrations: Migrations = [
  [
    /* Better Auth reads and writes these five by itself, so their columns have its names. A test
       compares them with what it expects. */
    `CREATE TABLE staff_users (
      id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL, updatedAt DATE NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'editor', 'helper')),
      getsEmails INTEGER NOT NULL, twoFactorEnabled INTEGER)`,
    `CREATE TABLE staff_sessions (
      id TEXT NOT NULL PRIMARY KEY, expiresAt DATE NOT NULL, token TEXT NOT NULL UNIQUE,
      createdAt DATE NOT NULL, updatedAt DATE NOT NULL, ipAddress TEXT, userAgent TEXT,
      userId TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      secondStep INTEGER NOT NULL)`,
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
    /* What is counted is stored as a keyed hash, because it names people and their networks. */
    `CREATE TABLE staff_attempts (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX staff_attempts_until ON staff_attempts (until)`,
  ],
];
