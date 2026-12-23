export const positiveCharges = [
  `CREATE TABLE IF NOT EXISTS orders (
    order_id TEXT PRIMARY KEY,
    checkout_id TEXT NOT NULL UNIQUE,
    buyer TEXT NOT NULL,
    payment_id TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    terms TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revision TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'placed',
    tracking TEXT,
    returned TEXT NOT NULL DEFAULT '[]',
    refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded BETWEEN 0 AND amount)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS orders_links (
    order_id TEXT PRIMARY KEY REFERENCES orders(order_id),
    token_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS orders_refunds (
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    refund_id TEXT NOT NULL,
    refunded INTEGER NOT NULL,
    PRIMARY KEY (order_id, refund_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS orders_actions (
    order_id TEXT NOT NULL REFERENCES orders(order_id),
    revision TEXT NOT NULL,
    command TEXT,
    restore TEXT,
    due_at INTEGER NOT NULL DEFAULT 0,
    restored_at INTEGER,
    PRIMARY KEY (order_id, revision)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS payments_checkouts (
  checkout_id TEXT PRIMARY KEY,
  buyer TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  provider TEXT NOT NULL,
  merchant TEXT NOT NULL,
  terms TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('creating', 'pending', 'expired', 'paid')),
  session_id TEXT,
  payment_id TEXT,
  fulfilled_at INTEGER,
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  UNIQUE (buyer, idempotency_key),
  UNIQUE (provider, merchant, session_id),
  UNIQUE (provider, merchant, payment_id),
  CHECK ((status = 'paid') = (payment_id IS NOT NULL)),
  CHECK (payment_id IS NULL OR session_id IS NOT NULL)
) STRICT`,
  `CREATE TABLE IF NOT EXISTS payments_refunds (
  reference TEXT PRIMARY KEY,
  checkout_id TEXT NOT NULL REFERENCES payments_checkouts(checkout_id),
  idempotency_key TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at INTEGER NOT NULL,
  refund_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed')),
  due_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT,
  notified_at INTEGER,
  UNIQUE (checkout_id, idempotency_key),
  UNIQUE (checkout_id, refund_id),
  CHECK (status = 'pending' OR refund_id IS NOT NULL)
) STRICT`,
  "CREATE INDEX IF NOT EXISTS orders_recent ON orders(created_at, order_id)",
  "CREATE INDEX IF NOT EXISTS orders_status ON orders(status, created_at, order_id)",
  `CREATE INDEX IF NOT EXISTS payments_refunds_due
  ON payments_refunds(status, due_at) WHERE notified_at IS NULL`,
];
