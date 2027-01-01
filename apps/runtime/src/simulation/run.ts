import { day } from "@repo/definition/time";
import { takeJobs, type Taken } from "@repo/kernel";
import { Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { runJob, startSchedules } from "../background.ts";
import { Host } from "../calling.ts";
import { atSimulatedTime, moveClockTo } from "./clock.ts";

/** A deployed site lets a job end what it left for later. Here the next job waits for that. */
const runWhole = Effect.fnUntraced(function* (job: Taken) {
  const later: Promise<unknown>[] = [];
  const context = { waitUntil: (work: Promise<unknown>) => void later.push(work) };
  yield* runJob(job).pipe(Effect.provideService(Host, { ...(yield* Host), context }));
  yield* Effect.promise(() => Promise.allSettled(later));
});

/** Does all jobs that are due, and what they add, one after the other. */
const drain = Effect.gen(function* () {
  const one = { places: 1, left: 1 };
  for (;;) {
    const taken = yield* takeJobs({
      secret: one,
      pakshi: one,
      site: one,
      both: one,
      services: one,
    });
    if (!taken.length) return;
    for (const job of taken) yield* runWhole(job);
  }
});

/** What a deployed site does whenever something is due. */
export const settle = atSimulatedTime(Effect.andThen(startSchedules, drain));

const ofSite = "site.";
const readNames = rowsOf(Schema.Struct({ name: Schema.String }));
const readRuns = rowsOf(
  Schema.Struct({ isOver: Schema.BooleanFromBit, error: Schema.NullOr(Schema.String) }),
);

/** Runs a job of the site without waiting for its time, and says why it failed, or `null`. */
export const runJobNow = Effect.fn("runJobNow")(function* (name: string) {
  const { sql } = yield* Database;
  // After a change of the site, its jobs are only listed once somebody has looked for what is due.
  yield* atSimulatedTime(startSchedules);
  const now = yield* atSimulatedTime(Clock.currentTimeMillis);
  const schedule = ofSite + name;
  const due = yield* sql`UPDATE pakshi_schedules SET next_at = ${now}
    WHERE name = ${schedule} RETURNING name`;
  if (!due.length) {
    const all = yield* readNames(
      sql`SELECT name FROM pakshi_schedules WHERE name LIKE ${`${ofSite}%`} ORDER BY name`,
    );
    const names = all.map((one) => one.name.slice(ofSite.length)).join(", ");
    return yield* new Refusal({
      code: "not_found",
      message: `The site has no job "${name}".`,
      fix: names ? `It has ${names}.` : "Write one with site.job in src/handlers.",
    });
  }
  yield* settle;
  const id = `site.run:${schedule}@${now}`;
  const look = readRuns(sql`SELECT
    NOT EXISTS (SELECT 1 FROM pakshi_jobs WHERE id = ${id} AND state = 'running') AS isOver,
    (SELECT error FROM pakshi_jobs_failed WHERE id = ${id}) AS error`);
  // The development server starts what is due as well, and can be the first.
  for (;;) {
    const [run] = yield* look;
    if (run?.isOver !== false) return run?.error ?? null;
    yield* Effect.sleep("100 millis");
  }
});

const Due = Schema.Struct({ at: Schema.NullOr(Schema.Int) });

/** When a schedule or a job is due next. */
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
        UNION ALL SELECT due_at FROM pakshi_jobs WHERE state = 'waiting'
        UNION ALL SELECT lease_until FROM pakshi_jobs WHERE state = 'running')`,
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
