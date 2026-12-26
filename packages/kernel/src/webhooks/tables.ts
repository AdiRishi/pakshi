import type { Migrations } from "@repo/module/runtime";

export const webhookMigrations: Migrations = [
  [
    /* What other services have sent, by a hash of their own name for it, so that the same message runs
       a single time. */
    `CREATE TABLE pakshi_incoming (
      id TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID`,
    `CREATE INDEX pakshi_incoming_at ON pakshi_incoming (at)`,

    /* Where the services are that the site tells something. A name stays when a release doesn't use it,
       because the next one may again. "is_off" is one that said itself that it wants no more. */
    `CREATE TABLE pakshi_receivers (
      name TEXT PRIMARY KEY, address TEXT, is_off INTEGER NOT NULL DEFAULT 0) STRICT, WITHOUT ROWID`,
    /* What they get. The data goes once the service has it, and 30 days after nobody tries any more.
       The rest stays for the list that staff see. One that "failed" is lost until staff send it again
       or say that it's fine. Nobody wants a "dropped" one to arrive. A service can repeat the data in
       its "answer", so that stays only while the message waits. "problem" is why there was none. */
    `CREATE TABLE pakshi_outgoing (
      id TEXT PRIMARY KEY, webhook TEXT NOT NULL, event TEXT, data TEXT,
      state TEXT NOT NULL CHECK (state IN ('waiting', 'taken', 'failed', 'dropped')),
      tries INTEGER NOT NULL DEFAULT 0, made_at INTEGER NOT NULL, tried_at INTEGER,
      status INTEGER, answer TEXT, problem TEXT) STRICT`,
    `CREATE INDEX pakshi_outgoing_of ON pakshi_outgoing (webhook, made_at)`,
    `CREATE INDEX pakshi_outgoing_tried ON pakshi_outgoing (webhook, state, tried_at)`,
    /* What the site's code sends a single time, by a hash, because its name can have a person in it. */
    `CREATE TABLE pakshi_outgoing_once (key TEXT PRIMARY KEY) STRICT, WITHOUT ROWID`,
  ],
];
