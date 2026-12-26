import type { JobQueue } from "@repo/module/host";
import type { Migrations, SiteStorage } from "@repo/module/runtime";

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
export const simulatedQueue = (storage: SiteStorage): JobQueue => ({
  sendBatch: async (messages) =>
    storage.transactionSync(() => {
      for (const { body } of messages)
        storage.sql.exec("INSERT INTO simulated_queue (message) VALUES (?)", JSON.stringify(body));
    }),
});
