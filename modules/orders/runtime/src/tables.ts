import { OrderStatus, type OrderContact } from "@repo/orders-contract";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const orders = sqliteTable("orders_records", {
  orderId: text("order_id").primaryKey(),
  number: integer("number").notNull(),
  checkoutId: text("checkout_id").notNull(),
  contact: text("contact", { mode: "json" }).$type<OrderContact>().notNull(),
  buyer: text("buyer").notNull(),
  paymentId: text("payment_id").notNull(),
  amount: integer("amount").notNull(),
  currency: text("currency").notNull(),
  terms: text("terms").notNull(),
  createdAt: integer("created_at").notNull(),
  /** Changes with every write. Staff send back the one they reviewed. */
  revision: text("revision").notNull(),
  status: text("status", { enum: OrderStatus.literals }).notNull().default("placed"),
  tracking: text("tracking"),
  returned: text("returned").notNull().default("[]"),
  refunded: integer("refunded").notNull().default(0),
  /** The last change of the refunded total that this order knows about. */
  refundChange: integer("refund_change").notNull().default(0),
  /** The return to stock that the queue gave up on, for staff to run again. */
  failedJob: text("failed_job"),
});

/** One private link for each order. Only the hash of its token is saved. */
export const links = sqliteTable("orders_private_links", {
  orderId: text("order_id").primaryKey(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: integer("expires_at").notNull(),
});

/**
 * What happened to an order, by the revision it replaced. The key lets only one change replace each
 * revision. A repeated command finds itself here.
 */
export const actions = sqliteTable("orders_actions", {
  orderId: text("order_id").notNull(),
  revision: text("revision").notNull(),
  command: text("command"),
  /** The goods to take back into stock. */
  restore: text("restore"),
  restoredAt: integer("restored_at"),
});

export const migrations = [
  [
    `CREATE TABLE orders_records (
      order_id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE,
      checkout_id TEXT NOT NULL UNIQUE, contact TEXT NOT NULL, buyer TEXT NOT NULL,
      payment_id TEXT NOT NULL, amount INTEGER NOT NULL CHECK (amount >= 0),
      currency TEXT NOT NULL, terms TEXT NOT NULL, created_at INTEGER NOT NULL,
      revision TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'placed', tracking TEXT,
      returned TEXT NOT NULL DEFAULT '[]',
      refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount),
      refund_change INTEGER NOT NULL DEFAULT 0, failed_job TEXT
    ) STRICT`,
    "CREATE INDEX orders_recent ON orders_records (created_at, order_id)",
    "CREATE INDEX orders_buyer ON orders_records (buyer, created_at, order_id)",
    "CREATE INDEX orders_status ON orders_records (status, created_at, order_id)",
    `CREATE TABLE orders_actions (
      order_id TEXT NOT NULL REFERENCES orders_records (order_id), revision TEXT NOT NULL,
      command TEXT, restore TEXT, restored_at INTEGER, PRIMARY KEY (order_id, revision)
    ) STRICT`,
    `CREATE INDEX orders_restocks ON orders_actions (order_id)
      WHERE restore IS NOT NULL AND restored_at IS NULL`,
  ],
] as const;

export const privateMigrations = [
  [
    `CREATE TABLE orders_private_links (
      order_id TEXT PRIMARY KEY REFERENCES orders_records (order_id),
      token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL
    ) STRICT`,
  ],
] as const;
