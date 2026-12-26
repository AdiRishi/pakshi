import { jobRetries } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { type Call, Database, Jobs, type Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { deliver, retryDelay } from "./deliver.ts";

const Taken = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  payload: Schema.fromJsonString(Schema.Json),
  is_secret: Schema.Int,
  attempts: Schema.Int,
  revision: Schema.String,
});
export type Taken = typeof Taken.Type;
const readTaken = rowsOf(Taken);

/**
 * Takes some of the jobs that are due, the oldest first. `runner` names this life of the site's
 * object. What an earlier life was doing when it ended is due again.
 */
export const takeJobs = Effect.fn("takeJobs")(function* (runner: string, most: number) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE pakshi_jobs SET runner = NULL, due_at = ${now}
    WHERE runner IS NOT NULL AND runner <> ${runner}`;
  if (most <= 0) return [];
  return yield* readTaken(sql`UPDATE pakshi_jobs SET runner = ${runner}, attempts = attempts + 1
    WHERE id IN (SELECT id FROM pakshi_jobs WHERE runner IS NULL AND due_at <= ${now}
      ORDER BY due_at LIMIT ${most})
    RETURNING id, name, payload, is_secret, attempts, revision`);
});

/** Longer work belongs into a workflow. */
const longest = "10 minutes";

/**
 * Runs a job that was taken, and takes it off the list, or puts it back for another attempt. It never
 * fails: staff see what went wrong.
 */
export const runTaken = Effect.fn("runTaken")(function* <Services>(
  { id, name, payload, is_secret: isSecret, attempts, revision }: Taken,
  run: (name: string, payload: Json) => Effect.Effect<unknown, Refusal, Services | Call>,
) {
  const { sql } = yield* Database;
  const jobs = yield* Jobs;
  const secret = isSecret ? jobs.secretOf(id) : undefined;
  const message = {
    id,
    name,
    payload: secret ?? payload,
    ...(isSecret && { shown: payload }),
  };
  const wasLost = isSecret === 1 && secret === undefined;
  const isOver =
    attempts > jobRetries || wasLost
      ? yield* deliver({ message, attempts, dead: true }, run)
      : yield* deliver({ message, attempts, dead: false }, (...asked) =>
          run(...asked).pipe(
            Effect.timeoutOrElse({
              duration: longest,
              orElse: () => Effect.die(new Error(`It took longer than ${longest}.`)),
            }),
          ),
        );
  if (isOver) {
    jobs.forgetSecret(id);
    yield* sql`DELETE FROM pakshi_jobs WHERE id = ${id} AND revision = ${revision}`;
    return;
  }
  const again = (yield* Clock.currentTimeMillis) + retryDelay(attempts) * 1000;
  yield* sql`UPDATE pakshi_jobs SET runner = NULL, due_at = ${again}
    WHERE id = ${id} AND revision = ${revision}`;
});
