import type { D1Database } from "@cloudflare/workers-types";
import type { Email, EmailProvider, Message, Notification } from "@pakshi/email-service";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

const maxAttempts = 3;
const leaseMillis = 30_000;
const turnMillis = 5_000;
const turnLimit = 10;

interface Claim extends Message {
  readonly attempts: number;
  readonly lease: string;
  readonly status: "pending" | "failed";
}

function history(db: D1Database, enabled: boolean) {
  const statuses: Email["statuses"] = (receipts) =>
    Effect.promise(async () => {
      const result = new Map<string, Notification>();
      if (!receipts.length) return result;
      if (!enabled) {
        // An environment that has never enabled Email has no delivery table.
        const initialized = await db
          .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'email_deliveries'")
          .first();
        if (!initialized) return result;
      }
      const rows = await db
        .prepare(`SELECT receipt, status, previous_attempts + attempts AS attempts, error
          FROM email_deliveries WHERE receipt IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(receipts))
        .all<Notification & { receipt: string }>();
      for (const { receipt, ...notification } of rows.results) result.set(receipt, notification);
      return result;
    });

  const status = (receipt: string) =>
    Effect.map(statuses([receipt]), (rows) => rows.get(receipt) ?? null);
  return { status, statuses };
}

export function emailHistory(db: D1Database) {
  return history(db, false);
}

export function makeEmail(db: D1Database, provider: EmailProvider) {
  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS email_deliveries (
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
          db.prepare(`CREATE INDEX IF NOT EXISTS email_due
            ON email_deliveries(due_at) WHERE status = 'pending'`),
        ]),
      ),
    );

  const enqueue: Email["enqueue"] = ({ receipt, form, destination }) =>
    db
      .prepare(`INSERT INTO email_deliveries (delivery_id, receipt, form, destination)
        SELECT hex(randomblob(16)), ?, ?, ? WHERE changes() = 1`)
      .bind(receipt, form, destination);

  const retry = Effect.fnUntraced(function* (receipt: string) {
    const result = yield* Effect.promise(() =>
      db
        .prepare(`UPDATE email_deliveries
          SET status = 'pending', previous_attempts = previous_attempts + attempts,
              attempts = 0, due_at = 0, lease = NULL, error = NULL
          WHERE receipt = ? AND status = 'failed'`)
        .bind(receipt)
        .run(),
    );
    return result.meta.changes === 1;
  });

  const claim = (now: number) =>
    Effect.promise(() =>
      db
        .prepare(`UPDATE email_deliveries SET
        lease = hex(randomblob(16)),
        due_at = ?1,
        attempts = min(attempts + 1, ?2),
        status = CASE WHEN attempts = ?2 THEN 'failed' ELSE 'pending' END,
        error = CASE WHEN attempts = ?2 THEN 'Provider did not reply' ELSE error END
        WHERE delivery_id = (
          SELECT delivery_id FROM email_deliveries
          WHERE status = 'pending' AND due_at <= ?3
          ORDER BY due_at, rowid LIMIT 1
        )
        RETURNING delivery_id AS deliveryId, receipt, form, destination, attempts, lease, status`)
        .bind(now + leaseMillis, maxAttempts, now)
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
      const dueAt = (yield* Clock.currentTimeMillis) + 1000 * 2 ** (attempts - 1);
      yield* Effect.promise(() =>
        db
          .prepare(`UPDATE email_deliveries SET status = ?, error = ?, due_at = ?, lease = NULL
          WHERE delivery_id = ? AND lease = ?`)
          .bind(outcome, error, dueAt, deliveryId, lease)
          .run(),
      );
    }
  });

  return { initialize, enqueue, ...history(db, true), retry, drain };
}
