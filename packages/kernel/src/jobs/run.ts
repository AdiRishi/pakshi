import { jobRetries } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { type Call, Database, Jobs, log, type Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { deliver, firstRetry, retryDelay } from "./deliver.ts";

const Taken = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  payload: Schema.fromJsonString(Schema.Json),
  secret: Schema.NullOr(Schema.String),
  attempts: Schema.Int,
  revision: Schema.String,
});
export type Taken = typeof Taken.Type;
const readTaken = rowsOf(Taken);

/** Without news for so long, in milliseconds, nobody is working on a job any more. */
const believed = 60_000;
const renewal = "20 seconds";

/** The attempts that a job gets, with the first one. */
const mostAttempts = jobRetries + 1;

/** The site's own code, which can wait for anybody. */
const ofSite = "site.run";

interface Room {
  /** How many may run at once. */
  readonly places: number;
  /** How many more may begin in this minute. */
  readonly left: number;
}
export interface Rooms {
  /** For codes and links that somebody waits for. Nothing else takes these places. */
  readonly secret: Room;
  /** Pakshi's own work, and that of the site's code. Neither can take all that is there for `both`. */
  readonly pakshi: Room;
  readonly site: Room;
  readonly both: Room;
}
const freeIn = ({ places, left }: Room, running: number) => Math.min(places - running, left);

const readRunning = rowsOf(
  Schema.Struct({
    secret: Schema.Int,
    site: Schema.Int,
    pakshi: Schema.Int,
    alone: Schema.Int,
  }),
);

/**
 * Takes the jobs that are due and fit in, the oldest first. Those with a secret always come first.
 * One that was cut off waits like one that failed, and runs when no other does.
 */
export const takeJobs = Effect.fn("takeJobs")(function* (rooms: Rooms) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE pakshi_jobs SET is_running = 0, alone = 1,
      due_at = CASE WHEN attempts >= ${mostAttempts} THEN ${now}
        ELSE ${now} + ${firstRetry} * (1 << (attempts - 1)) END
    WHERE is_running = 1 AND due_at <= ${now}`;
  const [running = { secret: 0, site: 0, pakshi: 0, alone: 0 }] =
    yield* readRunning(sql`SELECT count(secret) AS secret,
        count(*) FILTER (WHERE secret IS NULL AND name = ${ofSite}) AS site,
        count(*) FILTER (WHERE secret IS NULL AND name <> ${ofSite}) AS pakshi,
        count(*) FILTER (WHERE secret IS NULL AND alone = 1) AS alone
      FROM pakshi_jobs WHERE is_running = 1`);
  const take = (which: Statement<object>, room: number) =>
    room <= 0
      ? Effect.succeed([])
      : readTaken(sql`UPDATE pakshi_jobs
          SET is_running = 1, attempts = attempts + 1, due_at = ${now + believed}
          WHERE id IN (SELECT id FROM pakshi_jobs
            WHERE is_running = 0 AND due_at <= ${now} AND ${which} ORDER BY due_at LIMIT ${room})
          RETURNING id, name, payload, secret, attempts, revision`);

  const secret = yield* take(sql`secret IS NOT NULL`, freeIn(rooms.secret, running.secret));
  const others = running.site + running.pakshi;
  const free = freeIn(rooms.both, others);
  const waitsAlone = yield* sql`SELECT 1 FROM pakshi_jobs
    WHERE is_running = 0 AND due_at <= ${now} AND alone = 1 AND secret IS NULL LIMIT 1`;
  if (running.alone > 0) return secret;
  if (waitsAlone.length)
    return [
      ...secret,
      ...(yield* take(sql`alone = 1 AND secret IS NULL`, others ? 0 : Math.min(free, 1))),
    ];
  const pakshi = yield* take(
    sql`secret IS NULL AND name <> ${ofSite}`,
    Math.min(freeIn(rooms.pakshi, running.pakshi), free),
  );
  const site = yield* take(
    sql`secret IS NULL AND name = ${ofSite}`,
    Math.min(freeIn(rooms.site, running.site), free - pakshi.length),
  );
  return [...secret, ...pakshi, ...site];
});

/** Longer work belongs into a workflow. */
const longest = "10 minutes";

/**
 * Runs a job that was taken, and takes it off the list, or puts it back for another attempt. It never
 * fails: staff see what went wrong. If this can't even be written down, the job comes due by itself.
 */
export const runTaken = Effect.fn("runTaken")(function* <Services>(
  { id, name, payload, secret, attempts, revision }: Taken,
  run: (name: string, payload: Json) => Effect.Effect<unknown, Refusal, Services | Call>,
) {
  const { sql } = yield* Database;
  const opened = secret === null ? payload : (yield* Jobs).openSecret(secret);
  const isLocked = secret !== null && opened === null;
  const delivery = {
    message: { id, name, payload: opened, ...(secret !== null && { shown: payload }) },
    attempts: Math.min(attempts, mostAttempts),
    revision,
  };
  const isMine = sql`id = ${id} AND revision = ${revision}`;
  const goOn = Effect.gen(function* () {
    const until = (yield* Clock.currentTimeMillis) + believed;
    yield* sql`UPDATE pakshi_jobs SET due_at = ${until} WHERE ${isMine} AND is_running = 1`;
  }).pipe(
    Effect.catchCause((cause) => log.warning("A job can't say that it goes on", cause)),
    Effect.delay(renewal),
    Effect.repeat(Schedule.forever),
  );
  const work =
    attempts > mostAttempts
      ? deliver({ ...delivery, dead: "cut_off" }, run)
      : isLocked
        ? deliver({ ...delivery, dead: "locked" }, run)
        : deliver(delivery, (...asked) =>
            run(...asked).pipe(
              Effect.timeoutOrElse({
                duration: longest,
                orElse: () => Effect.die(new Error(`It took longer than ${longest}.`)),
              }),
            ),
          );
  if (yield* Effect.raceFirst(work, Effect.andThen(goOn, Effect.succeed(false)))) {
    yield* sql`DELETE FROM pakshi_jobs WHERE ${isMine}`;
    return;
  }
  const again = (yield* Clock.currentTimeMillis) + retryDelay(attempts);
  yield* sql`UPDATE pakshi_jobs SET is_running = 0, alone = 0, due_at = ${again} WHERE ${isMine}`;
});
