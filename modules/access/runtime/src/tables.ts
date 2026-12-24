import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const purchases = sqliteTable("access_purchases", {
  checkoutId: text("checkout_id").notNull(),
  customerId: text("customer_id").notNull(),
  resource: text("resource").notNull(),
  refundedAt: integer("refunded_at"),
});

export const memberships = sqliteTable("access_memberships", {
  checkoutId: text("checkout_id").notNull(),
  agreementId: text("agreement_id").notNull(),
  customerId: text("customer_id").notNull(),
  resource: text("resource").notNull(),
  startsAt: integer("starts_at").notNull(),
  endsAt: integer("ends_at").notNull(),
  revokedAt: integer("revoked_at"),
});

/** What the site told a listener, for the operator who helps them. */
export const reports = sqliteTable("access_reports", {
  reference: text("reference").primaryKey(),
  userId: text("user_id").notNull(),
  resource: text("resource").notNull(),
  checkoutId: text("checkout_id"),
  granted: integer("granted", { mode: "boolean" }).notNull(),
  expiresAt: integer("expires_at").notNull(),
});

export const migrations = [
  [
    `CREATE TABLE access_purchases (
      checkout_id TEXT NOT NULL, customer_id TEXT NOT NULL, resource TEXT NOT NULL,
      refunded_at INTEGER, PRIMARY KEY (checkout_id, resource)
    ) STRICT`,
    `CREATE INDEX access_owned ON access_purchases (customer_id, resource)
      WHERE refunded_at IS NULL`,
    `CREATE TABLE access_memberships (
      checkout_id TEXT NOT NULL, agreement_id TEXT NOT NULL, customer_id TEXT NOT NULL,
      resource TEXT NOT NULL, starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL,
      revoked_at INTEGER, PRIMARY KEY (checkout_id, resource)
    ) STRICT`,
    `CREATE INDEX access_periods ON access_memberships (customer_id, resource, ends_at)
      WHERE revoked_at IS NULL`,
    "CREATE INDEX access_agreement ON access_memberships (agreement_id) WHERE revoked_at IS NULL",
    `CREATE TABLE access_reports (
      reference TEXT PRIMARY KEY, user_id TEXT NOT NULL, resource TEXT NOT NULL,
      checkout_id TEXT, granted INTEGER NOT NULL CHECK (granted IN (0, 1)),
      expires_at INTEGER NOT NULL
    ) STRICT`,
    "CREATE INDEX access_expiry ON access_reports (expires_at)",
  ],
] as const;
