import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Database } from "../database/database.ts";
import { Refusal } from "../refusal.ts";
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

/** When a schedule runs next. It fails with a sentence if nobody can say. */
export const nextRun = Effect.fnUntraced(function* (
  { cron, timeZone }: Pick<Schedule, "cron" | "timeZone">,
  after: number,
) {
  const parsed = yield* Effect.fromResult(Cron.parse(cron, timeZone)).pipe(
    Effect.mapError(
      () =>
        new Refusal({
          code: "invalid",
          message: `"${cron}" in the time zone ${timeZone} isn't a schedule.`,
          fix: 'Write minute, hour, day, month and weekday, as in "0 9 * * *" for nine each morning.',
        }),
    ),
  );
  return Cron.next(parsed, new Date(after));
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

  const follow = Effect.fnUntraced(function* ({ name, job, payload, cron, timeZone }: Schedule) {
    const line = `${cron} ${timeZone}`;
    const row = known.get(name);
    if (row?.cron === line && row.next_at > now) return;
    const next = (yield* nextRun({ cron, timeZone }, now)).getTime();
    if (row?.cron !== line)
      return yield* sql`INSERT INTO pakshi_schedules (name, cron, next_at)
        VALUES (${name}, ${line}, ${next})
        ON CONFLICT (name) DO UPDATE SET cron = excluded.cron, next_at = excluded.next_at`;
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
  });
  for (const schedule of wanted)
    yield* follow(schedule).pipe(
      // The other schedules and everybody's saved jobs must not wait for this one.
      Effect.catchCause((cause) => Effect.logError("A schedule could not start", cause)),
      Effect.annotateLogs({ schedule: schedule.name }),
    );
  for (const { name } of wanted) known.delete(name);
  for (const name of known.keys()) yield* sql`DELETE FROM pakshi_schedules WHERE name = ${name}`;
  yield* sql`DELETE FROM pakshi_jobs_failed WHERE failed_at < ${now - keepFailures}`;
  yield* (yield* Jobs).sweep;
});
