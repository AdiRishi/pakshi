import type { D1Database } from "@cloudflare/workers-types";
import type { JobQueue } from "@repo/module/host";
import type { Migrations } from "@repo/module/runtime";

export const simulationMigrations: Migrations = [
  [
    `CREATE TABLE simulated_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, due_at INTEGER NOT NULL DEFAULT 0) STRICT`,
    `CREATE TABLE simulated_clock (ahead INTEGER NOT NULL) STRICT`,
    `INSERT INTO simulated_clock VALUES (0)`,
  ],
];

/**
 * A queue in the database, for local development and tests. It survives a restart, and a test can
 * wait until it is empty.
 */
export const simulatedQueue = (db: D1Database): JobQueue => ({
  sendBatch: async (messages) => {
    const insert = db.prepare("INSERT INTO simulated_queue (message) VALUES (?)");
    await db.batch(messages.map(({ body }) => insert.bind(JSON.stringify(body))));
  },
});
