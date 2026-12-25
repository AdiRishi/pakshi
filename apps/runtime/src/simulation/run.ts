import { jobRetries } from "@repo/definition";
import { Database } from "@repo/runtime";
import { retryDelay, type JobMessage } from "@repo/runtime/host";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { runClock, runJob } from "../background.ts";
import { Host } from "../calling.ts";
import { atSimulatedTime, moveClockTo } from "./clock.ts";

const Message: Schema.Codec<JobMessage> = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  payload: Schema.Json,
});
const Queued = Schema.Struct({
  id: Schema.Int,
  message: Schema.fromJsonString(Message),
  attempts: Schema.Int,
});

/** Cloudflare lets a job end what it left for later. Here the next job waits for that. */
const runWhole = Effect.fnUntraced(function* (message: JobMessage, attempts: number) {
  const later: Promise<unknown>[] = [];
  const context = { waitUntil: (work: Promise<unknown>) => void later.push(work) };
  const finished = yield* runJob(message, attempts, attempts > jobRetries).pipe(
    Effect.provideService(Host, { ...(yield* Host), context }),
  );
  yield* Effect.promise(() => Promise.allSettled(later));
  return finished;
});

/** Runs what waits in the simulated queue, and what that adds, until nothing is due. */
const drain = Effect.gen(function* () {
  const { sql } = yield* Database;
  const takeNext = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Queued,
    execute: () =>
      Effect.flatMap(
        Clock.currentTimeMillis,
        (now) => sql`DELETE FROM simulated_queue WHERE id = (
          SELECT id FROM simulated_queue WHERE due_at <= ${now} ORDER BY id LIMIT 1) RETURNING *`,
      ),
  });
  for (;;) {
    const [next] = yield* takeNext();
    if (!next) return;
    const attempts = next.attempts + 1;
    const finished = yield* runWhole(next.message, attempts);
    if (finished) continue;
    const due = (yield* Clock.currentTimeMillis) + retryDelay(attempts) * 1000;
    yield* sql`INSERT INTO simulated_queue (message, attempts, due_at)
      VALUES (${JSON.stringify(next.message)}, ${attempts}, ${due})`;
  }
});

/** What Cloudflare does by itself for a deployed site: the clock, then the queue. */
export const settle = atSimulatedTime(Effect.andThen(runClock, drain));

const Due = Schema.Struct({ at: Schema.NullOr(Schema.Int) });

const day = 86_400_000;

/** When a schedule, a saved job or a queued one is due next. */
export const readNextDue = atSimulatedTime(
  Effect.gen(function* () {
    const { sql } = yield* Database;
    const now = yield* Clock.currentTimeMillis;
    return yield* SqlSchema.findOne({
      Request: Schema.Void,
      Result: Due,
      // Pakshi's own schedules look for what was left behind, and each stop runs those that are due.
      // So the clock stops for them once a day, and a year passes in seconds.
      execute: () => sql`SELECT min(at) AS at FROM (
        SELECT CASE WHEN name LIKE 'site.%' THEN next_at ELSE max(next_at, ${now + day}) END AS at
          FROM pakshi_schedules
        UNION ALL SELECT due_at FROM pakshi_jobs_saved
        UNION ALL SELECT due_at FROM simulated_queue)`,
    })();
  }),
);

/** Moves the clock to a time, does what is due by then, and says when something falls due next. */
export const stepTo = Effect.fn("stepTo")(function* (time: number) {
  yield* moveClockTo(time);
  yield* settle;
  return yield* readNextDue;
});

/** A year with a job every minute would take an hour. A daily job still runs on each day of it. */
const mostStops = 1000;

/** Moves the clock to a time, and stops on the way wherever something falls due. */
export const advanceTo = Effect.fn("advanceTo")(function* (time: number) {
  yield* settle;
  let reached = yield* atSimulatedTime(Clock.currentTimeMillis);
  const step = (time - reached) / mostStops;
  let { at } = yield* readNextDue;
  while (reached < time) {
    reached = Math.min(time, Math.max(at ?? time, Math.ceil(reached + step)));
    ({ at } = yield* stepTo(reached));
  }
});
