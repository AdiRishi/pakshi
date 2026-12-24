import type { Terms } from "@repo/payments-contract";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const checkouts = sqliteTable("payments_checkouts", {
  checkoutId: text("checkout_id").primaryKey(),
  buyer: text("buyer").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  provider: text("provider").notNull(),
  merchant: text("merchant").notNull(),
  terms: text("terms", { mode: "json" }).$type<Terms>().notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  status: text("status", { enum: ["pending", "paid", "expired", "rejected"] }).notNull(),
  sessionId: text("session_id"),
  paymentId: text("payment_id"),
  /** The provider's date for the payment, or when Pakshi heard of it. */
  paidAt: integer("paid_at"),
  /** Whoever holds this is asking the provider about the payment. Nobody else may until it ends. */
  lease: text("lease"),
  leaseEndsAt: integer("lease_ends_at"),
  /** Null until a refund succeeds. A sale with nothing due can have a refund of zero. */
  refunded: integer("refunded"),
  /** Goes up each time `refunded` changes. */
  refundChange: integer("refund_change").notNull().default(0),
  /** The last change that the other modules know about. */
  appliedChange: integer("applied_change").notNull().default(0),
  /** Paid, and the other modules do not know yet all that the buyer paid and got back. */
  outstanding: integer("outstanding", { mode: "boolean" }).notNull().default(false),
  /** Expired here, but the provider can still take the payment until then. */
  lateUntil: integer("late_until"),
  /** The provider has not answered about this payment, its refunds or its disputes since then. */
  unansweredSince: integer("unanswered_since"),
  /** The member of staff who closed the checkout by hand. */
  settledBy: text("settled_by"),
  settledAt: integer("settled_at"),
  /** The delivery that the queue gave up on, for staff to run again. */
  failedJob: text("failed_job"),
});

/** One row for each paid sale whose goods, access and orders are in place. */
export const deliveries = sqliteTable("payments_deliveries", {
  checkoutId: text("checkout_id").primaryKey(),
  deliveredAt: integer("delivered_at").notNull(),
});

export const refunds = sqliteTable("payments_refunds", {
  reference: text("reference").primaryKey(),
  kind: text("kind", { enum: ["refund", "dispute"] })
    .notNull()
    .default("refund"),
  checkoutId: text("checkout_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  amount: integer("amount").notNull(),
  createdAt: integer("created_at").notNull(),
  refundId: text("refund_id"),
  status: text("status", { enum: ["pending", "succeeded", "failed"] }).notNull(),
  /** Whoever holds this is asking the provider about the refund. Nobody else may until it ends. */
  lease: text("lease"),
  leaseEndsAt: integer("lease_ends_at"),
  /** The member of staff who settled it by hand. */
  settledBy: text("settled_by"),
  settledAt: integer("settled_at"),
  /** The change of the checkout's total that first included this refund. */
  countedIn: integer("counted_in"),
  /** When it first counted. It stays, whatever happens to the refund later. */
  countedAt: integer("counted_at"),
  /** When one that had counted failed after all, because the bank sent it back or the dispute was won. */
  undoneAt: integer("undone_at"),
});

/** The payments of the test merchant, which only simulated environments use. */
export const testSessions = sqliteTable("payments_test_sessions", {
  id: text("id").primaryKey(),
  checkoutId: text("checkout_id").notNull(),
  token: text("token").notNull(),
  title: text("title").notNull(),
  amount: integer("amount").notNull(),
  currency: text("currency").notNull(),
  returnUrl: text("return_url").notNull(),
  createdAt: integer("created_at").notNull(),
  status: text("status", { enum: ["open", "cancelled", "paid"] }).notNull(),
  paymentId: text("payment_id"),
});

export const testRefunds = sqliteTable("payments_test_refunds", {
  id: text("id").primaryKey(),
  reference: text("reference").notNull(),
  sessionId: text("session_id").notNull(),
  amount: integer("amount").notNull(),
  createdAt: integer("created_at").notNull(),
});

/** What an expression inside the saved terms looks like to SQLite, which the index must match. */
export const agreement = "$.quote.lines[0].fulfilment.agreementId";
export const period = "$.quote.lines[0].fulfilment.startsAt";

export const migrations = [
  [
    `CREATE TABLE payments_checkouts (
      checkout_id TEXT PRIMARY KEY, buyer TEXT NOT NULL, idempotency_key TEXT NOT NULL,
      provider TEXT NOT NULL, merchant TEXT NOT NULL, terms TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'rejected')),
      session_id TEXT, payment_id TEXT, paid_at INTEGER, lease TEXT, lease_ends_at INTEGER,
      refunded INTEGER, refund_change INTEGER NOT NULL DEFAULT 0, applied_change INTEGER NOT NULL DEFAULT 0,
      outstanding INTEGER NOT NULL DEFAULT 0 CHECK (outstanding IN (0, 1)), failed_job TEXT,
      late_until INTEGER, unanswered_since INTEGER, settled_by TEXT, settled_at INTEGER,
      UNIQUE (buyer, idempotency_key),
      UNIQUE (provider, merchant, session_id),
      UNIQUE (provider, merchant, payment_id),
      CHECK ((status = 'paid') = (payment_id IS NOT NULL)),
      CHECK ((status = 'paid') = (paid_at IS NOT NULL)),
      CHECK (payment_id IS NULL OR session_id IS NOT NULL)
    ) STRICT`,
    "CREATE INDEX payments_newest ON payments_checkouts (created_at DESC, checkout_id DESC)",
    `CREATE INDEX payments_outstanding ON payments_checkouts (checkout_id)
      WHERE outstanding = 1 AND failed_job IS NULL`,
    `CREATE INDEX payments_failed ON payments_checkouts (checkout_id)
      WHERE failed_job IS NOT NULL`,
    `CREATE INDEX payments_late ON payments_checkouts (late_until)
      WHERE late_until IS NOT NULL`,
    `CREATE INDEX payments_silent ON payments_checkouts (unanswered_since)
      WHERE unanswered_since IS NOT NULL`,
    "CREATE INDEX payments_open ON payments_checkouts (expires_at) WHERE status = 'pending'",
    `CREATE INDEX payments_renewals
      ON payments_checkouts (json_extract(terms, '${agreement}'), json_extract(terms, '${period}'))
      WHERE status IN ('pending', 'paid') AND json_extract(terms, '${agreement}') IS NOT NULL`,
    `CREATE TABLE payments_deliveries (
      checkout_id TEXT PRIMARY KEY REFERENCES payments_checkouts (checkout_id),
      delivered_at INTEGER NOT NULL
    ) STRICT`,
    `CREATE TABLE payments_refunds (
      reference TEXT PRIMARY KEY,
      kind TEXT NOT NULL DEFAULT 'refund' CHECK (kind IN ('refund', 'dispute')),
      checkout_id TEXT NOT NULL REFERENCES payments_checkouts (checkout_id),
      idempotency_key TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
      created_at INTEGER NOT NULL, refund_id TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'succeeded', 'failed')),
      lease TEXT, lease_ends_at INTEGER, settled_by TEXT, settled_at INTEGER, counted_in INTEGER,
      counted_at INTEGER, undone_at INTEGER,
      UNIQUE (checkout_id, idempotency_key), UNIQUE (checkout_id, refund_id),
      CHECK (status != 'succeeded' OR refund_id IS NOT NULL)
    ) STRICT`,
    "CREATE INDEX payments_unsettled ON payments_refunds (checkout_id) WHERE status = 'pending'",
    `CREATE TABLE payments_test_sessions (
      id TEXT PRIMARY KEY, checkout_id TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount > 0), currency TEXT NOT NULL,
      return_url TEXT NOT NULL, created_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('open', 'cancelled', 'paid')),
      payment_id TEXT UNIQUE,
      CHECK ((status = 'paid') = (payment_id IS NOT NULL))
    ) STRICT`,
    `CREATE TABLE payments_test_refunds (
      id TEXT PRIMARY KEY, reference TEXT NOT NULL UNIQUE,
      session_id TEXT NOT NULL REFERENCES payments_test_sessions (id),
      amount INTEGER NOT NULL CHECK (amount > 0), created_at INTEGER NOT NULL
    ) STRICT`,
  ],
] as const;
