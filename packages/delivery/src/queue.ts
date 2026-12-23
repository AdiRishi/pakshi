import type { D1Database } from "@cloudflare/workers-types";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

const leaseMillis = 30_000;
const turnMillis = 5_000;
const turnLimit = 10;
const minute = 60_000;
const hour = 60 * minute;
export const retryDelays = [minute, 5 * minute, 30 * minute, 2 * hour, 8 * hour] as const;

export const runTurn = Effect.fnUntraced(function* (
  step: (now: number, deadline: number) => Effect.Effect<boolean>,
) {
  const deadline = (yield* Clock.currentTimeMillis) + turnMillis;
  let processed = 0;
  while (processed < turnLimit) {
    const now = yield* Clock.currentTimeMillis;
    if (now >= deadline) break;
    if (!(yield* step(now, deadline))) return { processed, more: false };
    processed++;
  }
  return { processed, more: true };
});

interface Claim {
  readonly deliveryId: string;
  readonly attempts: number;
  readonly attempt: number;
  readonly lease: string;
  readonly status: "pending" | "failed";
}

export interface SqlCondition {
  readonly where: string;
  readonly values: readonly (string | number)[];
}

interface Queue<Row> {
  readonly table: string;
  readonly columns: string;
  readonly scope?: SqlCondition;
  readonly delays: readonly number[];
  send(delivery: Row & Claim, deadline: number): Effect.Effect<void, string>;
}

export function drainQueue<Row>(db: Pick<D1Database, "prepare">, queue: Queue<Row>) {
  const { table, columns, scope, delays } = queue;
  const maxAttempts = delays.length + 1;
  const backoff = JSON.stringify(delays);

  // A lost reply must wait out both the lease and the retry delay.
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
            WHERE status = 'pending' AND due_at <= ?3 AND (${scope?.where ?? "1"})
            ORDER BY due_at, rowid LIMIT 1
          )
          RETURNING delivery_id AS deliveryId, attempts, previous_attempts + attempts AS attempt,
                    lease, status, ${columns}`)
        .bind(leaseMillis, maxAttempts, now, backoff, ...(scope?.values ?? []))
        .first<Row & Claim>(),
    );

  const step = Effect.fnUntraced(function* (now: number, deadline: number) {
    const delivery = yield* claim(now);
    if (!delivery) return false;
    if (delivery.status === "failed") return true;
    const result = yield* Effect.result(queue.send(delivery, deadline));
    const finished = yield* Clock.currentTimeMillis;
    if (finished >= now + leaseMillis) return true;

    const { deliveryId, attempts, lease } = delivery;
    const error = Result.isFailure(result) ? result.failure : null;
    const outcome = error === null ? "sent" : attempts === maxAttempts ? "failed" : "pending";
    const dueAt = finished + (delays[attempts - 1] ?? 0);
    yield* Effect.promise(() =>
      db
        .prepare(`UPDATE ${table} SET status = ?, error = ?, due_at = ?, lease = NULL
          WHERE delivery_id = ? AND lease = ?`)
        .bind(outcome, error, dueAt, deliveryId, lease)
        .run(),
    );
    return true;
  });

  return runTurn(step);
}
