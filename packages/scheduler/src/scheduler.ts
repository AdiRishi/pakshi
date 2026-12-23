import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import { runTurn, type SqlCondition } from "@repo/delivery";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { localTime, nextRun, Schedule, type ScheduleEvent } from "./calendar.ts";

interface Run {
  readonly handler: string;
  readonly version: number;
  readonly key: readonly string[];
  readonly payload: ScheduleEvent;
}

interface Options {
  readonly db: Pick<D1Database, "prepare" | "batch">;
  readonly environmentId: string;
  readonly revision: string;
  readonly preview: boolean;
  readonly prepare: (run: Run, guard: SqlCondition) => D1PreparedStatement;
}

const decode = Schema.decodeEffect(Schedule);
const active = "environment_id = ? AND revision = ? AND name = ?";
const due = `${active} AND next_at = ?`;

export function makeScheduler({ db, environmentId, revision, preview, prepare }: Options) {
  const initialize = () => [
    db.prepare(`CREATE TABLE IF NOT EXISTS job_schedules (
      environment_id TEXT NOT NULL,
      name TEXT NOT NULL,
      revision TEXT NOT NULL,
      handler TEXT NOT NULL,
      version INTEGER NOT NULL,
      cron TEXT NOT NULL,
      timezone TEXT NOT NULL,
      next_at INTEGER,
      PRIMARY KEY (environment_id, name)
    ) STRICT`),
    db.prepare(`CREATE INDEX IF NOT EXISTS job_schedule_due
      ON job_schedules(environment_id, revision, next_at, name)`),
  ];

  const configure = Effect.fnUntraced(function* (
    schedules: readonly Schedule[],
    guard: SqlCondition,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const rows = new Map<string, Schedule & { nextAt: number | null }>();
    for (const declaration of schedules) {
      const schedule = yield* Effect.mapError(
        decode(declaration),
        (error) => `Invalid schedule "${declaration.name}". ${error.message}`,
      );
      if (rows.has(schedule.name)) {
        return yield* Effect.fail(`Duplicate schedule "${schedule.name}".`);
      }
      const next = yield* Effect.try({
        try: () => nextRun(schedule, now),
        catch: () => `Check the cron expression and time zone for "${schedule.name}".`,
      });
      rows.set(schedule.name, { ...schedule, nextAt: preview ? null : next });
    }

    const definitions = JSON.stringify([...rows.values()]);
    return [
      db
        .prepare(`DELETE FROM job_schedules WHERE environment_id = ?
        AND name NOT IN (SELECT value ->> 'name' FROM json_each(?)) AND ${guard.where}`)
        .bind(environmentId, definitions, ...guard.values),
      db
        .prepare(`INSERT INTO job_schedules
          (environment_id, revision, name, handler, version, cron, timezone, next_at)
        SELECT ?, ?, value ->> 'name', value ->> 'handler', value ->> 'version',
          value ->> 'cron', value ->> 'timezone', value ->> 'nextAt'
        FROM json_each(?) WHERE ${guard.where}
        ON CONFLICT(environment_id, name) DO UPDATE SET
          revision = excluded.revision, handler = excluded.handler, version = excluded.version,
          cron = excluded.cron, timezone = excluded.timezone,
          next_at = CASE WHEN cron = excluded.cron AND timezone = excluded.timezone
                         AND next_at IS NOT NULL AND excluded.next_at IS NOT NULL
                    THEN next_at ELSE excluded.next_at END`)
        .bind(environmentId, revision, definitions, ...guard.values),
    ];
  });

  const occurrence = (schedule: Schedule, at: number, manualKey?: string) => {
    const { handler, version, name, timezone } = schedule;
    const manual = manualKey !== undefined;
    const scheduledAt = DateTime.formatIso(DateTime.makeUnsafe(at));
    const key = manual
      ? ["manual", name, manualKey]
      : ["schedule", name, localTime(at, timezone).toISOString().slice(0, 16)];
    return prepare(
      { handler, version, key, payload: { name, timezone, scheduledAt, manual } },
      {
        where: `EXISTS (SELECT 1 FROM job_schedules WHERE ${manual ? active : due})`,
        values: manual ? [environmentId, revision, name] : [environmentId, revision, name, at],
      },
    );
  };

  const advance = Effect.fnUntraced(function* (now: number) {
    const schedule = yield* Effect.promise(() =>
      db
        .prepare(`SELECT name, handler, version, cron, timezone, next_at AS nextAt
        FROM job_schedules WHERE environment_id = ? AND revision = ? AND next_at <= ?
        ORDER BY next_at, name LIMIT 1`)
        .bind(environmentId, revision, now)
        .first<Schedule & { nextAt: number }>(),
    );
    if (!schedule) return false;
    const { nextAt, name } = schedule;
    const next = nextRun(schedule, nextAt);
    const [, update] = yield* Effect.promise(() =>
      db.batch([
        occurrence(schedule, nextAt),
        db
          .prepare(`UPDATE job_schedules SET next_at = ? WHERE ${due}`)
          .bind(next, environmentId, revision, name, nextAt),
      ]),
    );
    return update?.meta.changes === 1;
  });

  const tick = () => (preview ? Effect.succeed({ processed: 0, more: false }) : runTurn(advance));

  const trigger = Effect.fnUntraced(function* (name: string, key: string) {
    const schedule = yield* Effect.promise(() =>
      db
        .prepare(`SELECT name, handler, version, cron, timezone FROM job_schedules WHERE ${active}`)
        .bind(environmentId, revision, name)
        .first<Schedule>(),
    );
    if (!schedule) return false;
    const now = yield* Clock.currentTimeMillis;
    const result = yield* Effect.promise(() => occurrence(schedule, now, key).run());
    return result.meta.changes === 1;
  });

  return { initialize, configure, tick, trigger };
}
