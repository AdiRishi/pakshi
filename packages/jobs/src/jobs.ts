import type { D1Database } from "@cloudflare/workers-types";
import { drainQueue, retryDelays } from "@repo/delivery";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type Handler, InvalidJobsConfig } from "./handlers.ts";

export interface JobsOptions {
  readonly db: Pick<D1Database, "prepare" | "batch">;
  readonly environmentId: string;
  readonly revision: string;
  readonly handlers: readonly Handler[];
}

export interface JobEvent {
  readonly handler: string;
  readonly version: number;
  readonly key: string;
  readonly payload: Schema.Json;
}

export interface DeliveryInfo {
  readonly deliveryId: string;
  readonly handler: string;
  readonly version: number;
  readonly attempts: number;
  readonly status: "pending" | "paused" | "failed" | "sent";
  readonly dueAt: number | null;
  readonly error: string | null;
}

interface StoredEvent extends Pick<JobEvent, "handler" | "version"> {
  readonly payload: string;
}

const compatible = `(handler, version) IN (
  SELECT handler, version FROM job_config WHERE environment_id = ? AND revision = ?
)`;

const validHandler = Schema.is(
  Schema.Struct({
    name: Schema.NonEmptyString,
    version: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
);

const handlerKey = (name: string, version: number) => `${version}:${name}`;

export function makeJobs({ db, environmentId, revision, handlers }: JobsOptions) {
  const registry = new Map(handlers.map((entry) => [handlerKey(entry.name, entry.version), entry]));

  const initialize = () =>
    Effect.asVoid(
      Effect.promise(() =>
        db.batch([
          db.prepare(`CREATE TABLE IF NOT EXISTS job_config (
            environment_id TEXT NOT NULL,
            revision TEXT NOT NULL,
            handler TEXT NOT NULL,
            version INTEGER NOT NULL,
            PRIMARY KEY (environment_id, handler, version)
          ) STRICT`),
          db.prepare(`CREATE TABLE IF NOT EXISTS job_deliveries (
            delivery_id TEXT PRIMARY KEY,
            environment_id TEXT NOT NULL,
            event_key TEXT NOT NULL,
            handler TEXT NOT NULL,
            version INTEGER NOT NULL CHECK (version > 0),
            payload TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed', 'sent')),
            attempts INTEGER NOT NULL DEFAULT 0,
            previous_attempts INTEGER NOT NULL DEFAULT 0,
            due_at INTEGER NOT NULL DEFAULT 0,
            lease TEXT,
            error TEXT,
            UNIQUE (environment_id, event_key)
          ) STRICT`),
          db.prepare(`CREATE INDEX IF NOT EXISTS job_due ON job_deliveries(environment_id, due_at)
            WHERE status = 'pending'`),
          db.prepare(`CREATE TABLE IF NOT EXISTS job_retries (
            delivery_id TEXT NOT NULL,
            attempts INTEGER NOT NULL,
            error TEXT NOT NULL,
            actor_id TEXT NOT NULL,
            retried_at INTEGER NOT NULL,
            PRIMARY KEY (delivery_id, attempts)
          ) STRICT`),
        ]),
      ),
    );

  const configure = Effect.fnUntraced(function* () {
    if (!handlers.every(validHandler) || registry.size !== handlers.length) {
      return yield* new InvalidJobsConfig({
        message: "Each handler needs a unique name and version.",
      });
    }
    const keys = handlers.map(({ name, version }) => [name, version]);
    yield* Effect.promise(() =>
      db.batch([
        db.prepare("DELETE FROM job_config WHERE environment_id = ?").bind(environmentId),
        db
          .prepare(`INSERT INTO job_config (environment_id, revision, handler, version)
          SELECT ?, ?, value ->> 0, value ->> 1 FROM json_each(?)`)
          .bind(environmentId, revision, JSON.stringify(keys)),
      ]),
    );
  });

  const prepare = (
    { handler, version, key, payload }: JobEvent,
    { onlyIfChanged = false }: { readonly onlyIfChanged?: boolean } = {},
  ) =>
    db
      .prepare(`INSERT INTO job_deliveries
      (delivery_id, environment_id, event_key, handler, version, payload)
      SELECT hex(randomblob(16)), ?, ?, ?, ?, ? WHERE ${onlyIfChanged ? "changes() = 1" : "1"}
      ON CONFLICT(environment_id, event_key) DO NOTHING`)
      .bind(
        environmentId,
        JSON.stringify(["event", handler, key]),
        handler,
        version,
        JSON.stringify(payload),
      );

  const enqueue = (event: JobEvent) =>
    Effect.promise(async () => (await prepare(event).run()).meta.changes === 1);

  const drain = () =>
    drainQueue<StoredEvent>(db, {
      table: "job_deliveries",
      columns: "handler, version, payload",
      scope: {
        where: `environment_id = ? AND ${compatible}`,
        values: [environmentId, environmentId, revision],
      },
      delays: retryDelays,
      send: Effect.fnUntraced(function* (delivery, deadline) {
        const handler = registry.get(handlerKey(delivery.handler, delivery.version));
        if (!handler) return yield* Effect.fail("Handler unavailable");
        const remaining = deadline - (yield* Clock.currentTimeMillis);
        if (remaining <= 0) return yield* Effect.fail("Handler timed out");
        yield* handler.dispatch(delivery).pipe(
          Effect.catchDefect(() => Effect.fail("Handler failed")),
          Effect.timeoutOrElse({
            duration: remaining,
            orElse: () => Effect.fail("Handler timed out"),
          }),
        );
      }),
    });

  const list = (options: { status?: DeliveryInfo["status"]; before?: string } = {}) =>
    Effect.promise(async () => {
      const rows = await db
        .prepare(`WITH deliveries AS (
          SELECT d.rowid AS position, d.delivery_id AS deliveryId, d.handler, d.version,
            d.previous_attempts + d.attempts AS attempts, d.error,
            CASE WHEN d.status = 'pending' AND c.handler IS NULL THEN 'paused'
                 ELSE d.status END AS status,
            CASE WHEN d.status = 'pending' AND c.handler IS NOT NULL THEN d.due_at END AS dueAt
          FROM job_deliveries d LEFT JOIN job_config c USING (environment_id, handler, version)
          WHERE d.environment_id = ?1
        )
        SELECT deliveryId, handler, version, attempts, status, dueAt, error
        FROM deliveries WHERE (?2 IS NULL OR status = ?2) AND
          (?3 IS NULL OR position < (SELECT rowid FROM job_deliveries
            WHERE environment_id = ?1 AND delivery_id = ?3))
        ORDER BY position DESC LIMIT 100`)
        .bind(environmentId, options.status ?? null, options.before ?? null)
        .all<DeliveryInfo>();
      return rows.results;
    });

  const retry = Effect.fnUntraced(function* (deliveryId: string, actorId: string) {
    const now = yield* Clock.currentTimeMillis;
    const [audit] = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`INSERT INTO job_retries (delivery_id, attempts, error, actor_id, retried_at)
          SELECT delivery_id, previous_attempts + attempts, error, ?, ?
          FROM job_deliveries WHERE environment_id = ? AND delivery_id = ?
            AND status = 'failed' AND ${compatible}`)
          .bind(actorId, now, environmentId, deliveryId, environmentId, revision),
        db
          .prepare(`UPDATE job_deliveries
          SET status = 'pending', previous_attempts = previous_attempts + attempts,
              attempts = 0, due_at = 0, lease = NULL, error = NULL
          WHERE delivery_id = ? AND changes() = 1`)
          .bind(deliveryId),
      ]),
    );
    return audit?.meta.changes === 1;
  });

  return { initialize, configure, prepare, enqueue, drain, list, retry };
}
