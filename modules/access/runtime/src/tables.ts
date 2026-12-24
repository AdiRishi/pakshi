import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Every reason that someone can open something, or could. Rows are never deleted. */
export const grants = sqliteTable("access_grants", {
  kind: text("kind", { enum: ["purchase", "pass", "gift"] }).notNull(),
  /** The checkout that paid for it, or the ID of what staff gave. */
  source: text("source").notNull(),
  /** The pass that this period belongs to. */
  agreementId: text("agreement_id"),
  customerId: text("customer_id").notNull(),
  resource: text("resource").notNull(),
  startsAt: integer("starts_at").notNull(),
  /** Null for good. */
  endsAt: integer("ends_at"),
  givenBy: text("given_by"),
  note: text("note"),
  /** A refund or a member of staff ended it before its time. */
  endedAt: integer("ended_at"),
  endedBy: text("ended_by"),
});

/** What visitors could not open. One for each person and thing, for 30 days. */
export const reports = sqliteTable("access_reports", {
  reference: text("reference").primaryKey(),
  userId: text("user_id").notNull(),
  resource: text("resource").notNull(),
  checkoutId: text("checkout_id"),
  granted: integer("granted", { mode: "boolean" }).notNull(),
  reportedAt: integer("reported_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const migrations = [
  [
    `CREATE TABLE access_grants (
      kind TEXT NOT NULL CHECK (kind IN ('purchase', 'pass', 'gift')), source TEXT NOT NULL,
      agreement_id TEXT, customer_id TEXT NOT NULL, resource TEXT NOT NULL,
      starts_at INTEGER NOT NULL, ends_at INTEGER, given_by TEXT, note TEXT,
      ended_at INTEGER, ended_by TEXT, PRIMARY KEY (kind, source, resource),
      CHECK ((kind = 'pass') = (agreement_id IS NOT NULL))
    ) STRICT`,
    "CREATE INDEX access_people ON access_grants (customer_id, resource)",
    "CREATE INDEX access_resources ON access_grants (resource)",
    "CREATE INDEX access_agreements ON access_grants (agreement_id)",
    `CREATE TABLE access_reports (
      reference TEXT PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL,
      checkout_id TEXT, granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
      reported_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, UNIQUE (user_id, resource)
    ) STRICT`,
    "CREATE INDEX access_expiry ON access_reports (expires_at)",
  ],
] as const;
