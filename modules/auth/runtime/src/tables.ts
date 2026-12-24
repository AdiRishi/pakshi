import { sessionTriggers, type Names } from "@repo/sign-in";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Better Auth's tables. A backup leaves out the private ones. */
export const names = {
  user: "auth_user",
  account: "auth_private_account",
  session: "auth_private_session",
  verification: "auth_private_verification",
  cookie: "site",
} satisfies Names;
export const twoFactorTable = "auth_two_factor";

/** The columns this module uses. Better Auth reads and writes these tables itself. */
export const users = sqliteTable(names.user, {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  twoFactorEnabled: integer("twoFactorEnabled", { mode: "boolean" }),
  createdAt: text("createdAt").notNull(),
});
export const verifications = sqliteTable(names.verification, {
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
});
export const twoFactors = sqliteTable(twoFactorTable, { userId: text("userId").notNull() });

export const emailFailures = sqliteTable("auth_email_failures", {
  reason: text("reason").primaryKey(),
  count: integer("count").notNull(),
  lastAt: text("last_at").notNull(),
});

export const rateLimits = sqliteTable("auth_private_rate_limit", {
  key: text("key").primaryKey(),
  /** Milliseconds since 1970. */
  expires: integer("expires").notNull(),
});

/** Changes to visitors' accounts. A year later the entry is deleted. */
export const history = sqliteTable("auth_history", {
  id: integer("id").primaryKey(),
  at: text("at").notNull(),
  /** Empty when the visitor made the change. */
  staffId: text("staff_id"),
  staffEmail: text("staff_email"),
  action: text("action", { enum: ["two-step-off", "deleted"] }).notNull(),
  /** Empty when the change was for every visitor. */
  visitor: text("visitor"),
});

/** A sign-in that passed the old password must not finish with its second factor. */
const endChallenges = [
  ["set", "INSERT"],
  ["changed", "UPDATE OF password"],
].map(
  ([name, event]) => `CREATE TRIGGER auth_password_${name}_challenges
    AFTER ${event} ON auth_private_account
    BEGIN
      DELETE FROM auth_private_verification
        WHERE value = NEW.userId AND identifier GLOB '2fa-*';
    END`,
);

export const migrations = [
  [
    `CREATE TABLE auth_user (
      id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL, image TEXT, createdAt DATE NOT NULL,
      updatedAt DATE NOT NULL, twoFactorEnabled INTEGER
    )`,
    `CREATE TABLE auth_two_factor (
      id TEXT NOT NULL PRIMARY KEY, secret TEXT NOT NULL, backupCodes TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
      verified INTEGER, failedVerificationCount INTEGER, lockedUntil DATE
    )`,
    "CREATE INDEX auth_user_newest ON auth_user (createdAt, id)",
    "CREATE INDEX auth_two_factor_secret_idx ON auth_two_factor (secret)",
    "CREATE INDEX auth_two_factor_userId_idx ON auth_two_factor (userId)",
    `CREATE TABLE auth_email_failures (
      reason TEXT PRIMARY KEY, count INTEGER NOT NULL, last_at TEXT NOT NULL
    ) STRICT`,
    `CREATE TABLE auth_history (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, staff_id TEXT, staff_email TEXT,
      action TEXT NOT NULL, visitor TEXT
    ) STRICT`,
    "CREATE INDEX auth_history_at ON auth_history (at)",
  ],
] as const;

/** Sessions, passwords and codes. A restored site starts with none of them. */
export const privateMigrations = [
  [
    `CREATE TABLE auth_private_session (
      id TEXT NOT NULL PRIMARY KEY, expiresAt DATE NOT NULL, token TEXT NOT NULL UNIQUE,
      createdAt DATE NOT NULL, updatedAt DATE NOT NULL, ipAddress TEXT, userAgent TEXT,
      userId TEXT NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE
    )`,
    `CREATE TABLE auth_private_account (
      id TEXT NOT NULL PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES auth_user (id) ON DELETE CASCADE,
      accessToken TEXT, refreshToken TEXT, idToken TEXT, accessTokenExpiresAt DATE,
      refreshTokenExpiresAt DATE, scope TEXT, password TEXT,
      createdAt DATE NOT NULL, updatedAt DATE NOT NULL
    )`,
    `CREATE TABLE auth_private_verification (
      id TEXT NOT NULL PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
      expiresAt DATE NOT NULL, createdAt DATE NOT NULL, updatedAt DATE NOT NULL
    )`,
    "CREATE INDEX auth_private_session_userId_idx ON auth_private_session (userId)",
    "CREATE INDEX auth_private_account_userId_idx ON auth_private_account (userId)",
    `CREATE INDEX auth_private_verification_identifier_idx
      ON auth_private_verification (identifier)`,
    ...sessionTriggers(names, "auth"),
    ...endChallenges,
    `CREATE TRIGGER auth_two_factor_sessions
      AFTER UPDATE OF twoFactorEnabled ON auth_user
      WHEN NEW.twoFactorEnabled IS NOT OLD.twoFactorEnabled
      BEGIN
        DELETE FROM auth_private_session WHERE userId = NEW.id;
      END`,
    `CREATE TABLE auth_private_rate_limit (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
    ) STRICT`,
    "CREATE INDEX auth_private_rate_limit_expiry ON auth_private_rate_limit (expires)",
  ],
] as const;
