import { Database, isOneOf, Jobs, log, note, Refusal, type Schedule } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Cron from "effect/Cron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

const Known = Schema.Struct({
  name: Schema.String,
  cron: Schema.String,
  next_at: Schema.Int,
});

const nextRun = Effect.fnUntraced(function* (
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

const startedMeanwhile = "schedules.started";
const keepFailures = 30 * 86_400_000;

/**
 * Saves a job for each schedule that is due. It compares what is stored with what the live release
 * wants, so a release needs no step of its own, only this once. It also forgets old failures, except
 * those of the jobs in `kept`.
 */
export const tick = Effect.fn("tick")(function* (
  wanted: readonly Schedule[],
  kept: readonly { readonly _tag: string }[] = [],
) {
  const { sql, batch, guard } = yield* Database;
  const jobs = yield* Jobs;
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
    // After an outage it runs once for the time that it missed. Of two checks at the same moment, the
    // second finds that the time has moved on.
    const isDue = sql`name = ${name} AND next_at = ${row.next_at}`;
    yield* batch([
      guard(
        startedMeanwhile,
        sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM pakshi_schedules WHERE ${isDue})`,
      ),
      yield* jobs.save({ _tag: job, payloadSchema: Schema.Json }, payload, {
        key: `${name}@${row.next_at}`,
        at: new Date(now),
      }),
      sql`UPDATE pakshi_schedules SET next_at = ${next}, last_at = ${row.next_at} WHERE ${isDue}`,
    ]).pipe(
      Effect.catchTag("RuleBroken", (broken) =>
        broken.rule === startedMeanwhile ? Effect.void : Effect.die(broken),
      ),
    );
  });
  for (const schedule of wanted)
    yield* Effect.andThen(note({ schedule: schedule.name }), follow(schedule)).pipe(
      // The other schedules and everybody's saved jobs must not wait for this one.
      Effect.catchCause((cause) => log.error("A schedule could not start", cause)),
    );
  for (const { name } of wanted) known.delete(name);
  for (const name of known.keys()) yield* sql`DELETE FROM pakshi_schedules WHERE name = ${name}`;
  yield* sql`DELETE FROM pakshi_jobs_failed WHERE status <> 'unconfirmed'
    AND failed_at < ${now - keepFailures} AND NOT ${isOneOf(
      sql,
      "name",
      kept.map(({ _tag }) => _tag),
    )}`;
});
