import type { D1Database } from "@cloudflare/workers-types";
import { drainQueue, retryDelays, type SqlCondition } from "@repo/delivery";
import { makeScheduler, Schedule } from "@repo/scheduler";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { type Handler, InvalidJobsConfig } from "./handlers.ts";

export interface JobsOptions {
  readonly db: Pick<D1Database, "prepare" | "batch">;
  readonly environmentId: string;
  readonly revision: string;
  readonly preview: boolean;
  readonly handlers: readonly Handler[];
  readonly schedules?: readonly Schedule[];
}

interface Subscriber {
  readonly handler: string;
  readonly version: number;
}

export interface JobEvent extends Subscriber {
  readonly key: string;
  readonly payload: Schema.Json;
}

export type DeliveryInfo = Subscriber & {
  readonly deliveryId: string;
  readonly attempts: number;
  /** Null for a delivery saved before the Runtime recorded this time. */
  readonly createdAt: number | null;
  /** Staff started this run of a schedule by hand. */
  readonly manual: boolean;
} & (
    | { readonly status: "pending"; readonly dueAt: number; readonly error: string | null }
    | { readonly status: "paused"; readonly dueAt: null; readonly error: string | null }
    | { readonly status: "failed"; readonly dueAt: null; readonly error: string }
    | { readonly status: "sent"; readonly dueAt: null; readonly error: null }
  );

type DeliveryRow<Info> = Info extends DeliveryInfo
  ? Omit<Info, "manual"> & { readonly manual: number }
  : never;

export interface DeliveryQuery {
  readonly status?: DeliveryInfo["status"];
  readonly before?: string;
}

export interface ScheduleInfo {
  readonly name: string;
  readonly cron: string;
  readonly timezone: string;
  readonly nextAt: number | null;
}

export interface JobsReport {
  readonly deliveries: readonly DeliveryInfo[];
  readonly schedules: readonly ScheduleInfo[];
}

interface StoredEvent extends Subscriber {
  readonly payload: string;
}

const compatible = `c.environment_id = job_deliveries.environment_id
  AND c.handler = job_deliveries.handler AND c.version = job_deliveries.version
  AND (c.preview = 0 OR event_key ->> 0 <> 'schedule')`;
const active = `EXISTS (SELECT 1 FROM job_config c
  WHERE ${compatible} AND c.revision = ? AND c.preview = ?)`;

const validHandler = Schema.is(
  Schema.Struct({
    name: Schedule.fields.handler,
    version: Schedule.fields.version,
  }),
);

const handlerKey = (name: string, version: number) => `${version}:${name}`;

export function makeJobs({
  db,
  environmentId,
  revision,
  preview,
  handlers,
  schedules = [],
}: JobsOptions) {
  const registry = new Map(handlers.map((entry) => [handlerKey(entry.name, entry.version), entry]));

  const insert = (
    { handler, version, key, payload }: Omit<JobEvent, "key"> & { readonly key: readonly string[] },
    guard: SqlCondition,
  ) =>
    db
      .prepare(`INSERT INTO job_deliveries
        (delivery_id, environment_id, event_key, handler, version, payload, created_at)
        SELECT hex(randomblob(16)), ?, ?, ?, ?, ?, unixepoch() * 1000 WHERE ${guard.where}
        ON CONFLICT(environment_id, event_key) DO NOTHING`)
      .bind(
        environmentId,
        JSON.stringify(key),
        handler,
        version,
        JSON.stringify(payload),
        ...guard.values,
      );

  const scheduler = makeScheduler({ db, environmentId, revision, preview, prepare: insert });

  const initialize = () =>
    Effect.promise(async () => {
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS job_deployments (
            environment_id TEXT PRIMARY KEY,
            deployment INTEGER NOT NULL
          ) STRICT`),
        db.prepare(`CREATE TABLE IF NOT EXISTS job_config (
            environment_id TEXT NOT NULL,
            revision TEXT NOT NULL,
            preview INTEGER NOT NULL,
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
            created_at INTEGER,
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
        ...scheduler.initialize(),
      ]);
      const created = db.prepare(
        "SELECT 1 FROM pragma_table_info('job_deliveries') WHERE name = 'created_at'",
      );
      if (await created.first()) return;
      try {
        await db.prepare("ALTER TABLE job_deliveries ADD COLUMN created_at INTEGER").run();
      } catch (error) {
        // Two initializers can both observe the old schema.
        if (!(await created.first())) throw error;
      }
    });

  /** Whether staff have anything to see: a configured handler or a saved delivery. */
  const reportable = () =>
    Effect.promise(async () => {
      // An upgraded Runtime can receive a sign-in before it creates its tables.
      const initialized = await db
        .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'job_config'")
        .first();
      if (!initialized) return false;
      const found = await db
        .prepare(`SELECT 1 WHERE EXISTS (SELECT 1 FROM job_config WHERE environment_id = ?1)
          OR EXISTS (SELECT 1 FROM job_deliveries WHERE environment_id = ?1)`)
        .bind(environmentId)
        .first();
      return found !== null;
    });

  const configure = Effect.fnUntraced(function* (deployment?: number) {
    const guard: SqlCondition =
      deployment === undefined
        ? { where: "1", values: [] }
        : {
            where:
              "NOT EXISTS (SELECT 1 FROM job_deployments WHERE environment_id = ? AND deployment >= ?)",
            values: [environmentId, deployment],
          };
    if (deployment !== undefined) {
      // A managed recovery scan can race a publish. Check again inside the write batch.
      const newer = yield* Effect.promise(() =>
        db
          .prepare(`SELECT 1 WHERE ${guard.where}`)
          .bind(...guard.values)
          .first(),
      );
      if (!newer) return;
    }
    if (!handlers.every(validHandler) || registry.size !== handlers.length) {
      return yield* new InvalidJobsConfig({
        message: "Each handler needs a unique name and version.",
      });
    }
    for (const schedule of schedules) {
      if (!registry.has(handlerKey(schedule.handler, schedule.version))) {
        return yield* new InvalidJobsConfig({
          message: `Schedule "${schedule.name}" needs handler "${schedule.handler}" version ${schedule.version}.`,
        });
      }
    }
    const changes = yield* Effect.mapError(
      scheduler.configure(schedules, guard),
      (message) => new InvalidJobsConfig({ message }),
    );
    const keys = handlers.map(({ name, version }) => [name, version]);
    yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`DELETE FROM job_config WHERE environment_id = ? AND ${guard.where}`)
          .bind(environmentId, ...guard.values),
        db
          .prepare(`INSERT INTO job_config (environment_id, revision, preview, handler, version)
          SELECT ?, ?, ?, value ->> 0, value ->> 1 FROM json_each(?) WHERE ${guard.where}`)
          .bind(environmentId, revision, Number(preview), JSON.stringify(keys), ...guard.values),
        ...changes,
        ...(deployment === undefined
          ? []
          : [
              db
                .prepare(`INSERT INTO job_deployments VALUES (?, ?)
            ON CONFLICT(environment_id) DO UPDATE SET deployment = excluded.deployment
            WHERE deployment < excluded.deployment`)
                .bind(environmentId, deployment),
            ]),
      ]),
    );
  });

  const prepareEvent = (event: JobEvent, guard: SqlCondition) =>
    insert({ ...event, key: ["event", event.handler, event.key] }, guard);

  const prepare = (
    event: JobEvent,
    { onlyIfChanged = false }: { readonly onlyIfChanged?: boolean } = {},
  ) => prepareEvent(event, { where: onlyIfChanged ? "changes() = 1" : "1", values: [] });

  const enqueue = (event: JobEvent) =>
    Effect.promise(async () => (await prepare(event).run()).meta.changes === 1);

  const emit = (event: JobEvent) =>
    Effect.asVoid(
      Effect.promise(() =>
        prepareEvent(event, {
          where:
            "EXISTS (SELECT 1 FROM job_config WHERE environment_id=? AND handler=? AND version=?)",
          values: [environmentId, event.handler, event.version],
        }).run(),
      ),
    );

  const drain = () =>
    drainQueue<StoredEvent>(db, {
      table: "job_deliveries",
      columns: "handler, version, payload",
      scope: {
        where: `environment_id = ? AND ${active}`,
        values: [environmentId, revision, Number(preview)],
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

  const list = (options: DeliveryQuery = {}) =>
    Effect.promise(async () => {
      const rows = await db
        .prepare(`WITH deliveries AS (
          SELECT rowid AS position, delivery_id AS deliveryId, handler, version,
            previous_attempts + attempts AS attempts, error, due_at,
            created_at AS createdAt, event_key ->> 0 = 'manual' AS manual,
            CASE WHEN status = 'pending' AND NOT EXISTS (
              SELECT 1 FROM job_config c WHERE ${compatible}
            ) THEN 'paused' ELSE status END AS status
          FROM job_deliveries WHERE environment_id = ?1
        )
        SELECT deliveryId, handler, version, attempts, status, error, createdAt, manual,
          CASE WHEN status = 'pending' THEN due_at END AS dueAt
        FROM deliveries WHERE (?2 IS NULL OR status = ?2) AND
          (?3 IS NULL OR position < (SELECT rowid FROM job_deliveries
            WHERE environment_id = ?1 AND delivery_id = ?3))
        ORDER BY position DESC LIMIT 100`)
        .bind(environmentId, options.status ?? null, options.before ?? null)
        .all<DeliveryRow<DeliveryInfo>>();
      return rows.results.map((row): DeliveryInfo => ({ ...row, manual: row.manual === 1 }));
    });

  const report = (options: DeliveryQuery): Effect.Effect<JobsReport> =>
    Effect.all({
      deliveries: list(options),
      schedules: Effect.promise(async () => {
        const { results } = await db
          .prepare(`SELECT name, cron, timezone, next_at AS nextAt FROM job_schedules
            WHERE environment_id = ? AND revision = ? ORDER BY name`)
          .bind(environmentId, revision)
          .all<ScheduleInfo>();
        return results;
      }),
    });

  const retry = Effect.fnUntraced(function* (deliveryId: string, actorId: string) {
    const now = yield* Clock.currentTimeMillis;
    const [audit] = yield* Effect.promise(() =>
      db.batch([
        db
          .prepare(`INSERT INTO job_retries (delivery_id, attempts, error, actor_id, retried_at)
          SELECT delivery_id, previous_attempts + attempts, error, ?, ?
          FROM job_deliveries WHERE environment_id = ? AND delivery_id = ?
            AND status = 'failed' AND ${active}`)
          .bind(actorId, now, environmentId, deliveryId, revision, Number(preview)),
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

  return {
    initialize,
    configure,
    prepare,
    enqueue,
    emit,
    tick: scheduler.tick,
    trigger: scheduler.trigger,
    drain,
    list,
    reportable,
    report,
    retry,
  };
}
