import type { D1Database } from "@cloudflare/workers-types";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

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

const leaseMillis = 30_000;
const turnMillis = 5_000;
const turnLimit = 10;

interface Claim extends Message {
  readonly attempts: number;
  readonly lease: string;
  readonly status: "pending" | "failed";
}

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
  const maxAttempts = delays.length + 1;
  const backoff = JSON.stringify(delays);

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

  // If a worker loses the reply, wait for both the lease and the retry delay.
  const claim = (now: number) =>
    Effect.promise(() =>
      db
        .prepare(`UPDATE ${table} SET
        lease = hex(randomblob(16)),
        due_at = ?3 + max(?1, coalesce(json_extract(?4, '$[' || attempts || ']'), 0)),
        attempts = min(attempts + 1, ?2),
        status = CASE WHEN attempts = ?2 THEN 'failed' ELSE 'pending' END,
        error = CASE WHEN attempts = ?2 THEN 'Provider did not reply' ELSE error END
        WHERE delivery_id = (
          SELECT delivery_id FROM ${table}
          WHERE status = 'pending' AND due_at <= ?3
          ORDER BY due_at, rowid LIMIT 1
        )
        RETURNING delivery_id AS deliveryId, receipt, form, destination, attempts, lease, status`)
        .bind(leaseMillis, maxAttempts, now, backoff)
        .first<Claim>(),
    );

  const drain = Effect.fnUntraced(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + turnMillis;
    for (let i = 0; i < turnLimit; i++) {
      const now = yield* Clock.currentTimeMillis;
      if (now >= deadline) return;
      const delivery = yield* claim(now);
      if (!delivery) return;
      if (delivery.status === "failed") continue;
      const { deliveryId, receipt, form, destination, attempts, lease } = delivery;
      const result = yield* Effect.result(
        provider.send({ deliveryId, receipt, form, destination }),
      );
      const error = Result.isFailure(result) ? result.failure : null;
      const outcome = error === null ? "sent" : attempts === maxAttempts ? "failed" : "pending";
      const dueAt = (yield* Clock.currentTimeMillis) + (delays[attempts - 1] ?? 0);
      yield* Effect.promise(() =>
        db
          .prepare(`UPDATE ${table} SET status = ?, error = ?, due_at = ?, lease = NULL
          WHERE delivery_id = ? AND lease = ?`)
          .bind(outcome, error, dueAt, deliveryId, lease)
          .run(),
      );
    }
  });

  return { initialize, enqueue, ...history(db, channel, true), retry, drain };
}
