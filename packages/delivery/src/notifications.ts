import type { D1Database } from "@cloudflare/workers-types";
import * as Effect from "effect/Effect";

import { drainQueue } from "./queue.ts";

export interface Message {
  readonly deliveryId: string;
  readonly receipt: string;
  readonly form: string;
  readonly destination: string;
}

export interface DeliveryProvider {
  send(message: Message): Effect.Effect<void, string>;
}

export interface Notification {
  readonly status: "pending" | "failed" | "sent";
  readonly attempts: number;
  readonly error: string | null;
}

type Database = Pick<D1Database, "prepare" | "batch">;

const minute = 60_000;
const hour = 60 * minute;
const channels = {
  email: {
    table: "email_deliveries",
    index: "email_due",
    guard: "changes() = 1",
    delays: [1_000, 2_000],
  },
  webhook: {
    table: "forms_webhook_deliveries",
    index: "forms_webhook_due",
    guard: "EXISTS (SELECT 1 FROM forms_submissions WHERE receipt = ?1)",
    delays: [minute, 5 * minute, 30 * minute, 2 * hour, 8 * hour],
  },
} as const;
type Channel = keyof typeof channels;

function history(db: Database, channel: Channel, enabled: boolean) {
  const { table } = channels[channel];
  const statuses = (
    receipts: readonly string[],
  ): Effect.Effect<ReadonlyMap<string, Notification>> =>
    Effect.promise(async () => {
      const result = new Map<string, Notification>();
      if (!receipts.length) return result;
      if (!enabled) {
        // A channel disabled now can have history from an earlier deployment.
        const initialized = await db
          .prepare("SELECT 1 FROM sqlite_schema WHERE name = ?")
          .bind(table)
          .first();
        if (!initialized) return result;
      }
      const rows = await db
        .prepare(`SELECT receipt, status, previous_attempts + attempts AS attempts, error
          FROM ${table} WHERE receipt IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(receipts))
        .all<Notification & { receipt: string }>();
      for (const { receipt, ...notification } of rows.results) result.set(receipt, notification);
      return result;
    });

  const status = (receipt: string) =>
    Effect.map(statuses([receipt]), (rows) => rows.get(receipt) ?? null);
  return { status, statuses };
}

export function deliveryHistory(db: Database, channel: Channel) {
  return history(db, channel, false);
}

export function makeDelivery(db: Database, channel: Channel, provider: DeliveryProvider) {
  const { table, index, guard, delays } = channels[channel];
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS ${table} (
            delivery_id TEXT PRIMARY KEY,
            receipt TEXT NOT NULL UNIQUE,
            form TEXT NOT NULL,
            destination TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed', 'sent')),
            attempts INTEGER NOT NULL DEFAULT 0,
            previous_attempts INTEGER NOT NULL DEFAULT 0,
            due_at INTEGER NOT NULL DEFAULT 0,
            lease TEXT,
            error TEXT
          ) STRICT`),
          db.prepare(`CREATE INDEX IF NOT EXISTS ${index}
            ON ${table}(due_at) WHERE status = 'pending'`),
        ]),
      ),
    );

  const enqueue = ({ receipt, form, destination }: Omit<Message, "deliveryId">) =>
    db
      .prepare(`INSERT INTO ${table} (delivery_id, receipt, form, destination)
        SELECT hex(randomblob(16)), ?1, ?2, ?3 WHERE ${guard}`)
      .bind(receipt, form, destination);

  const retry = Effect.fnUntraced(function* (receipt: string) {
    const result = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE ${table}
          SET status = 'pending', previous_attempts = previous_attempts + attempts,
              attempts = 0, due_at = 0, lease = NULL, error = NULL
          WHERE receipt = ? AND status = 'failed'`)
        .bind(receipt)
        .run(),
    );
    return result.meta.changes === 1;
  });

  const drain = () =>
    Effect.asVoid(
      drainQueue<Message>(db, {
        table,
        columns: "receipt, form, destination",
        delays,
        send: ({ deliveryId, receipt, form, destination }) =>
          provider.send({ deliveryId, receipt, form, destination }),
      }),
    );

  return {
    initialize,
    enqueue,
    ...history(db, channel, true),
    retry,
    drain,
  };
}
