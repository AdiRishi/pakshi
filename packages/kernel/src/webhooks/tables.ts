import type { Migrations } from "@repo/module/runtime";

export const webhookMigrations: Migrations = [
  [
    /* What other services have sent, by a hash of their own name for it, so that the same message runs
       a single time. */
    `CREATE TABLE pakshi_incoming (
      id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_incoming_at ON pakshi_incoming (at)`,

    `CREATE TABLE pakshi_receivers (
      name TEXT PRIMARY KEY, address TEXT,
      revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
      is_off INTEGER NOT NULL DEFAULT 0 CHECK (is_off IN (0, 1))) STRICT, WITHOUT ROWID`,

    `CREATE TABLE pakshi_outgoing (
      id TEXT PRIMARY KEY, webhook TEXT NOT NULL REFERENCES pakshi_receivers(name),
      event TEXT, data TEXT CHECK (json_valid(data)), receiver_revision INTEGER, attempt_id TEXT,
      state TEXT NOT NULL CHECK (state IN ('waiting', 'taken', 'failed', 'dropped')),
      tries INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0), made_at INTEGER NOT NULL, tried_at INTEGER,
      status INTEGER, answer TEXT, problem TEXT,
      CHECK (state <> 'waiting' OR data IS NOT NULL),
      CHECK (state NOT IN ('taken', 'dropped') OR data IS NULL),
      CHECK (state = 'waiting' OR answer IS NULL)) STRICT`,
    `CREATE INDEX pakshi_outgoing_of ON pakshi_outgoing (webhook, made_at, id)`,
    `CREATE INDEX pakshi_outgoing_tried ON pakshi_outgoing (webhook, state, tried_at)`,
    /* What the site's code sends a single time, by a hash, because its name can have a person in it. */
    `CREATE TABLE pakshi_outgoing_once (key TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`,
  ],
];
