import { jobRetries } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { never } from "@repo/module/host";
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
  release: Schema.NullOr(Schema.Int),
  saved_at: Schema.NullOr(Schema.Int),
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
/** In this form the query can use the index of these jobs. */
const toService = "name = 'webhooks.send'";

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
  /** `places` for each other service that the site sends messages to, so a slow one only delays its own. */
  readonly services: Room;
}
/** What one take starts of the messages for all other services together. */
const mostMessages = 100;
const freeIn = ({ places, left }: Room, running: number) => Math.min(places - running, left);

const readRunning = rowsOf(
  Schema.Struct({ secret: Schema.Int, site: Schema.Int, pakshi: Schema.Int, cut: Schema.Int }),
);
const none = { secret: 0, site: 0, pakshi: 0, cut: 0 };

/**
 * Takes the jobs that are due and fit in, the oldest first. Those with a secret always come first.
 *
 * One that was cut off waits like one that failed, because it may be what ended the object. If it is
 * Pakshi's own, it then runs while no other of Pakshi's does. The site's code has a Worker with a
 * memory of its own, so its jobs go on beside that, and one of those that were cut off at a time.
 * Messages for other services have places of their own.
 */
export const takeJobs = Effect.fn("takeJobs")(function* (rooms: Rooms) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE pakshi_jobs SET is_running = 0, was_cut_off = 1,
      due_at = CASE WHEN attempts >= ${mostAttempts} THEN ${now}
        ELSE ${now} + ${firstRetry} * (1 << (attempts - 1)) END
    WHERE is_running = 1 AND due_at <= ${now}`;
  const isSite = sql`secret IS NULL AND name = ${ofSite}`;
  const isToService = sql.literal(toService);
  const isPakshi = sql`secret IS NULL AND name <> ${ofSite} AND NOT ${isToService}`;
  const [running = none] = yield* readRunning(sql`SELECT count(secret) AS secret,
        count(*) FILTER (WHERE ${isSite}) AS site, count(*) FILTER (WHERE ${isPakshi}) AS pakshi,
        count(*) FILTER (WHERE ${isPakshi} AND was_cut_off = 1) AS cut
      FROM pakshi_jobs WHERE is_running = 1`);
  const isDue = sql`is_running = 0 AND due_at <= ${now}`;
  const take = (which: Statement<object>, room: number) =>
    room <= 0
      ? Effect.succeed([])
      : readTaken(sql`UPDATE pakshi_jobs
          SET is_running = 1, attempts = attempts + 1, due_at = ${now + believed}
          WHERE id IN (SELECT id FROM pakshi_jobs WHERE ${isDue} AND ${which}
            ORDER BY due_at LIMIT ${room})
          RETURNING id, name, payload, secret, attempts, revision, release, saved_at`);
  let free = freeIn(rooms.both, running.site + running.pakshi);

  const takePakshis = Effect.gen(function* () {
    if (running.cut > 0) return [];
    const room = Math.min(freeIn(rooms.pakshi, running.pakshi), free);
    const isCut = sql`${isPakshi} AND was_cut_off = 1`;
    const waits = yield* sql`SELECT 1 FROM pakshi_jobs WHERE ${isDue} AND ${isCut} LIMIT 1`;
    if (!waits.length) return yield* take(isPakshi, room);
    return yield* take(isCut, running.pakshi > 0 ? 0 : Math.min(room, 1));
  });
  const secret = yield* take(sql`secret IS NOT NULL`, freeIn(rooms.secret, running.secret));
  const pakshi = yield* takePakshis;
  free -= pakshi.length;
  const site = yield* take(
    sql`${isSite} AND (was_cut_off = 0 OR id = (SELECT id FROM pakshi_jobs
      WHERE ${isDue} AND ${isSite} AND was_cut_off = 1
        AND NOT EXISTS (SELECT 1 FROM pakshi_jobs
          WHERE is_running = 1 AND ${isSite} AND was_cut_off = 1)
      ORDER BY due_at LIMIT 1))`,
    Math.min(freeIn(rooms.site, running.site), free),
  );
  // Those that run already come first, and take the places of their service.
  const messages = yield* take(
    sql`id IN (SELECT id FROM pakshi_receivers r JOIN pakshi_jobs ON id IN (
      SELECT id FROM pakshi_jobs WHERE ${isToService} AND payload ->> 'webhook' = r.name
        AND (is_running = 1 OR due_at <= ${now})
      ORDER BY is_running DESC, due_at LIMIT ${rooms.services.places}))`,
    Math.min(rooms.services.left, mostMessages),
  );
  return [...secret, ...pakshi, ...site, ...messages];
});

const readFrom = rowsOf(Schema.Struct({ number: Schema.Int, live_at: Schema.Int }));
const liveNow = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [live] = yield* readFrom(sql`SELECT number, live_at FROM pakshi_releases
    WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`);
  return live;
});
/**
 * The release with which a job runs, or `null` for the live one. A visitor can have a newer one before
 * it is live, and only that one knows what they sent. A job from before the live release went live
 * runs with the live one, also after somebody went back to it.
 */
export const releaseOf = Effect.fnUntraced(function* ({
  release,
  saved_at: savedAt,
}: Pick<Taken, "release" | "saved_at">) {
  if (release === null || savedAt === null) return null;
  const { sql } = yield* Database;
  const live = yield* liveNow;
  if (live && (release <= live.number || savedAt < live.live_at)) return null;
  const stored = yield* sql`SELECT 1 FROM pakshi_releases WHERE number = ${release}`;
  return stored.length ? release : null;
});

/**
 * Whether a release after the live one has saved a job. It isn't live yet, or somebody went back from
 * it and can go forward again.
 */
export const isOfLaterRelease = Effect.fnUntraced(function* ({ release }: Pick<Taken, "release">) {
  const live = yield* liveNow;
  return release !== null && (live === undefined || release > live.number);
});

/** Leaves a job that was taken to the release that saved it. The live one doesn't know what it is. */
export const leaveToRelease = Effect.fnUntraced(function* ({ id, revision }: Taken) {
  const { sql } = yield* Database;
  yield* sql`UPDATE pakshi_jobs SET is_running = 0, attempts = 0, due_at = ${never}
    WHERE id = ${id} AND revision = ${revision}`;
});

/** Longer work belongs into a workflow. */
const longest = "10 minutes";

/**
 * Runs a job that was taken, and takes it off the list, or puts it back for another attempt. It never
 * fails: staff see what went wrong. If this can't even be written down, the job comes due by itself.
 * Answers whether Pakshi has given it up.
 */
export const runTaken = Effect.fn("runTaken")(function* <Services>(
  { id, name, payload, secret, attempts, revision, release, saved_at: savedAt }: Taken,
  run: (name: string, payload: Json) => Effect.Effect<unknown, Refusal, Services | Call>,
) {
  const { sql } = yield* Database;
  const opened = secret === null ? payload : (yield* Jobs).openSecret(secret);
  const isLocked = secret !== null && opened === null;
  const delivery = {
    message: { id, name, payload: opened, ...(secret !== null && { shown: payload }) },
    attempts: Math.min(attempts, mostAttempts),
    revision,
    release,
    savedAt,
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
  const end = yield* Effect.raceFirst(work, Effect.andThen(goOn, Effect.succeed(false)));
  if (typeof end === "object") {
    // It has an attempt behind it, so a copy of the database takes it for one that the site is doing.
    yield* sql`UPDATE pakshi_jobs SET is_running = 0, was_cut_off = 0, attempts = 1,
      due_at = ${end.againAt} WHERE ${isMine}`;
    return false;
  }
  if (end) {
    yield* sql`DELETE FROM pakshi_jobs WHERE ${isMine}`;
    return (yield* sql`SELECT 1 FROM pakshi_jobs_failed WHERE id = ${id}`).length > 0;
  }
  const again = (yield* Clock.currentTimeMillis) + retryDelay(attempts);
  yield* sql`UPDATE pakshi_jobs SET is_running = 0, was_cut_off = 0, due_at = ${again} WHERE ${isMine}`;
  return false;
});
