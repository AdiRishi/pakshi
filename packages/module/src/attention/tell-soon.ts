import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Database } from "../database/database.ts";
import { rowsOf } from "../database/rows.ts";
import { Jobs } from "../jobs/jobs.ts";
import { job } from "../operations/job.ts";

/** Writes to staff about what has gone wrong. Pakshi's kernel does it. */
export const tellJob = job("problems.tell", {});

const key = "next";
const readDue = rowsOf(Schema.Struct({ due_at: Schema.Int }));

/** Looks at that time, or earlier if that is planned already. */
export const tellAt = Effect.fnUntraced(function* (at: number) {
  const { sql } = yield* Database;
  const [planned] = yield* readDue(sql`SELECT due_at FROM pakshi_jobs
    WHERE id = ${`${tellJob._tag}:${key}`} AND state = 'waiting'`);
  if (planned && planned.due_at <= at) return;
  yield* yield* (yield* Jobs).save(tellJob, {}, { key, at: new Date(at) });
});

/** What breaks one thing often breaks others, and all of them are one email. */
const collecting = 10 * 60_000;

/** For whoever has just written down a problem that a person has to look at. */
export const tellSoon = Effect.flatMap(Clock.currentTimeMillis, (now) => tellAt(now + collecting));
