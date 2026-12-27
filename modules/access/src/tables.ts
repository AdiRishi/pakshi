import type { Migrations } from "@repo/module/runtime";

export const migrations: Migrations = [
  [
    /* One row for each reason and each thing that it opens. `entry` is an ID or "all". `until` is
       what the site sees, and `closes_at` is when it stops. A row stays after that, so that a
       payment that is reported again doesn't open anything a second time. */
    `CREATE TABLE access_grants (
      account_id TEXT NOT NULL, collection TEXT NOT NULL, entry TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('payment', 'subscription', 'gift')),
      source TEXT NOT NULL, since INTEGER NOT NULL, until INTEGER, closes_at INTEGER,
      closes_because TEXT NOT NULL CHECK (closes_because IN
        ('refunded', 'not_renewed', 'payment_failed', 'removed', 'expired')),
      ended INTEGER NOT NULL DEFAULT 0 CHECK (ended IN (0, 1)),
      PRIMARY KEY (account_id, collection, entry, kind, source)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX access_grants_holders ON access_grants (collection, account_id)`,
    /* Once only a shared grant remains, an earlier refund no longer explains the eventual end. */
    `CREATE TABLE access_told (
      account_id TEXT NOT NULL, collection TEXT NOT NULL, entry TEXT NOT NULL, holds_until INTEGER,
      has_direct INTEGER NOT NULL CHECK (has_direct IN (0, 1)),
      PRIMARY KEY (account_id, collection, entry)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX access_told_until ON access_told (holds_until) WHERE holds_until IS NOT NULL`,
    `CREATE TABLE access_members (
      through TEXT NOT NULL, holder TEXT NOT NULL, account_id TEXT NOT NULL,
      PRIMARY KEY (through, holder, account_id)) STRICT, WITHOUT ROWID`,
    `CREATE INDEX access_members_account ON access_members (account_id)`,
    /* What a record holds for everybody whose account points at it. `through` is its collection. */
    `CREATE TABLE access_shared (
      through TEXT NOT NULL, holder TEXT NOT NULL, collection TEXT NOT NULL, entry TEXT NOT NULL,
      since INTEGER NOT NULL, until INTEGER,
      closes_because TEXT NOT NULL DEFAULT 'expired' CHECK (
        closes_because = 'expired' OR (closes_because = 'removed' AND until IS NOT NULL)),
      PRIMARY KEY (through, holder, collection, entry)) STRICT, WITHOUT ROWID`,
  ],
];
