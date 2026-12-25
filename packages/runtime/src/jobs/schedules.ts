import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Database } from "../database/database.ts";
import { Jobs } from "./jobs.ts";

export interface Schedule {
  /** Names this schedule and no other. */
  readonly name: string;
  /** The job that it starts. */
  readonly job: string;
  readonly payload: object;
  readonly cron: string;
  readonly timeZone: string;
}

const Known = Schema.Struct({
  name: Schema.String,
  cron: Schema.String,
  next_at: Schema.Int,
});

const keepFailures = 30 * 86_400_000;

/**
 * Runs every minute. It starts the schedules that are due and sends what was left behind. It
 * compares what is stored with what the live release wants, so a release needs no step of its own.
 */
export const tick = Effect.fn("tick")(function* (wanted: readonly Schedule[]) {
  const { sql, batch } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const readKnown = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Known,
    execute: () => sql`SELECT name, cron, next_at FROM pakshi_schedules`,
  });
  const known = new Map((yield* readKnown()).map((row) => [row.name, row]));

  for (const { name, job, payload, cron, timeZone } of wanted) {
    const line = `${cron} ${timeZone}`;
    const next = Cron.next(Cron.parseUnsafe(cron, timeZone), new Date(now)).getTime();
    const row = known.get(name);
    known.delete(name);
    if (row?.cron !== line) {
      yield* sql`INSERT INTO pakshi_schedules (name, cron, next_at) VALUES (${name}, ${line}, ${next})
        ON CONFLICT (name) DO UPDATE SET cron = excluded.cron, next_at = excluded.next_at`;
      continue;
    }
    if (row.next_at > now) continue;
    // After an outage it runs once for the time that it missed. Its ID says which run it is, so two
    // checks at the same moment start one job.
    const start: readonly Statement<object>[] = [
      sql`INSERT INTO pakshi_jobs_saved (id, name, payload, due_at, revision)
        SELECT ${`${name}@${row.next_at}`}, ${job}, ${JSON.stringify(payload)}, ${now},
          ${crypto.randomUUID()}
        FROM pakshi_schedules WHERE name = ${name} AND next_at = ${row.next_at}
        ON CONFLICT (id) DO NOTHING`,
      sql`UPDATE pakshi_schedules SET next_at = ${next}, last_at = ${row.next_at}
        WHERE name = ${name} AND next_at = ${row.next_at}`,
    ];
    yield* batch(start);
  }
  for (const name of known.keys()) yield* sql`DELETE FROM pakshi_schedules WHERE name = ${name}`;
  yield* sql`DELETE FROM pakshi_jobs_failed WHERE failed_at < ${now - keepFailures}`;
  yield* (yield* Jobs).sweep;
});
