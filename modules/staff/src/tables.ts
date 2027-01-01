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
      twoFactorEnabled INTEGER, broughtBy TEXT)`,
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

    `CREATE TABLE staff_setup (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      ownership INTEGER NOT NULL, initialized_at INTEGER, access_revision TEXT NOT NULL) STRICT`,
    `INSERT INTO staff_setup VALUES (1, 0, NULL, lower(hex(randomblob(16))))`,
    `CREATE TABLE staff_invitations (
      id TEXT PRIMARY KEY, token_hash TEXT UNIQUE, email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL, invited_by TEXT REFERENCES staff_users (id) ON DELETE CASCADE,
      setup_ownership INTEGER, setup_studio TEXT, expires_at INTEGER NOT NULL) STRICT`,
    `CREATE UNIQUE INDEX staff_first_owner ON staff_invitations ((1)) WHERE setup_ownership IS NOT NULL`,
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

    /* A null target means all current and future records of this directory. */
    `CREATE TABLE staff_assignments (
      staff_id TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE,
      directory TEXT NOT NULL, target TEXT, role TEXT NOT NULL,
      UNIQUE (staff_id, directory, target)) STRICT`,
    `CREATE INDEX staff_assignments_target ON staff_assignments (directory, target)`,
    `CREATE INDEX staff_assignments_role ON staff_assignments (role, staff_id)`,
    `CREATE TRIGGER staff_assignments_exclusive BEFORE INSERT ON staff_assignments
      WHEN EXISTS (SELECT 1 FROM staff_assignments
        WHERE staff_id = NEW.staff_id AND directory = NEW.directory AND target IS NULL)
        OR (NEW.target IS NULL AND EXISTS (SELECT 1 FROM staff_assignments
          WHERE staff_id = NEW.staff_id AND directory = NEW.directory))
      BEGIN SELECT RAISE(ABORT, 'All excludes other assignments'); END`,
    `CREATE TRIGGER staff_assignments_identity BEFORE UPDATE OF staff_id, directory, target
      ON staff_assignments BEGIN SELECT RAISE(ABORT, 'Assignment identity cannot change'); END`,

    /* The views that the team has saved, by the list that they belong to. */
    `CREATE TABLE staff_views (
      id TEXT PRIMARY KEY, operation TEXT NOT NULL, collection TEXT, name TEXT NOT NULL,
      asked TEXT NOT NULL, view TEXT NOT NULL, names TEXT NOT NULL, is_counted INTEGER NOT NULL,
      changed_at INTEGER NOT NULL) STRICT`,
    `CREATE INDEX staff_views_of ON staff_views (operation, collection)`,

    /* Has a row while everybody on the team has to use an authenticator app. */
    `CREATE TABLE staff_app_required (since INTEGER NOT NULL) STRICT`,

    `CREATE TABLE staff_module_actions (
      digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
  ],
  [
    `CREATE TABLE staff_active_scopes (
      collection TEXT PRIMARY KEY, key TEXT NOT NULL, directory TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE staff_scope_reviews (
      digest TEXT PRIMARY KEY, reviewer TEXT NOT NULL REFERENCES staff_users (id) ON DELETE CASCADE)
      STRICT, WITHOUT ROWID`,
    `CREATE TRIGGER staff_joined AFTER INSERT ON staff_users BEGIN
      UPDATE staff_setup SET access_revision = lower(hex(randomblob(16)));
    END`,
  ],
  [`ALTER TABLE staff_invitations ADD COLUMN replacement TEXT`],
  [
    `CREATE TABLE staff_departed_owners (
      email TEXT PRIMARY KEY, ownership INTEGER NOT NULL) STRICT`,
    `CREATE TABLE staff_succession (
      id TEXT PRIMARY KEY, ownership INTEGER NOT NULL, revision TEXT NOT NULL,
      email TEXT NOT NULL, member TEXT NOT NULL, existing INTEGER NOT NULL, displaced TEXT, objection TEXT) STRICT`,
    `CREATE UNIQUE INDEX staff_single_claim ON staff_succession ((1))`,
    `CREATE TABLE staff_successors (
      id TEXT PRIMARY KEY, claim TEXT NOT NULL UNIQUE REFERENCES staff_succession(id) ON DELETE CASCADE,
      token TEXT, issued INTEGER NOT NULL, expires INTEGER NOT NULL, accepted INTEGER, session TEXT,
      password TEXT, name TEXT, secret TEXT, codes TEXT, enrollment TEXT, attempts INTEGER NOT NULL DEFAULT 0,
      used TEXT) STRICT`,
    `CREATE TABLE staff_succession_receipts (
      id TEXT PRIMARY KEY, member TEXT NOT NULL, displaced TEXT, at INTEGER NOT NULL) STRICT`,
  ],
  // The Runtime before this one reads `names`, which can hold only permissions.
  [`ALTER TABLE staff_views ADD COLUMN needs TEXT`],
  [
    `CREATE TABLE staff_recovery (
      claim TEXT PRIMARY KEY REFERENCES staff_succession (id) ON DELETE CASCADE,
      requester TEXT NOT NULL, reason TEXT NOT NULL, requested_at INTEGER NOT NULL,
      notice TEXT NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE TABLE staff_recovery_proofs (
      state TEXT PRIMARY KEY, verifier TEXT NOT NULL, client TEXT NOT NULL, account_name TEXT NOT NULL,
      decision TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
  ],
];
