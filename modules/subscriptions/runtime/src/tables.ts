import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const agreements = sqliteTable("subscriptions_agreements", {
  /** The first checkout ID of the pass. */
  agreementId: text("agreement_id").primaryKey(),
  customerId: text("customer_id").notNull(),
  plan: text("plan").notNull(),
  nonRenewingAt: integer("non_renewing_at"),
});

export const periods = sqliteTable("subscriptions_periods", {
  checkoutId: text("checkout_id").primaryKey(),
  agreementId: text("agreement_id").notNull(),
  startsAt: integer("starts_at").notNull(),
  endsAt: integer("ends_at").notNull(),
  /** The member of staff who gave the period, and what they wrote about it. */
  givenBy: text("given_by"),
  note: text("note"),
  /** A refund or a member of staff ended it before its time. */
  endedAt: integer("ended_at"),
  endedBy: text("ended_by"),
});

export const migrations = [
  [
    `CREATE TABLE subscriptions_agreements (
      agreement_id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, plan TEXT NOT NULL,
      non_renewing_at INTEGER
    ) STRICT`,
    "CREATE INDEX subscriptions_customer ON subscriptions_agreements (customer_id)",
    `CREATE TABLE subscriptions_periods (
      checkout_id TEXT PRIMARY KEY,
      agreement_id TEXT NOT NULL REFERENCES subscriptions_agreements (agreement_id),
      starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
      given_by TEXT, note TEXT, ended_at INTEGER, ended_by TEXT
    ) STRICT`,
    "CREATE INDEX subscriptions_history ON subscriptions_periods (agreement_id)",
  ],
] as const;
