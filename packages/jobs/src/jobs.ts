import {
  Invocation,
  JobError,
  JobRefused,
  type Database,
  type JobFailure,
  type Jobs,
  type Statement,
} from "@pakshi/runtime";
import type { Json } from "@repo/protocol";
import { nextRun, type Schedule } from "@repo/scheduler";
import { and, asc, count, desc, eq, exists, gt, lte, or, sql, type SQL } from "drizzle-orm";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { failures, saved, schedules } from "./tables.ts";

const deadSuffix = "-dead";

/** With the delays below, a provider gets almost six hours to recover before the queue gives up. */
export const jobRetries = 10;
const firstRetrySeconds = 20;
/** An hour more than the longest wait between two attempts, in case the queue is behind. */
const lostAfter = (firstRetrySeconds * 2 ** (jobRetries - 1) + 3600) * 1000;

export interface JobMessage {
  /** One queue can serve several environments. */
  readonly environment: string;
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly payload: Json;
  /** When the job was saved, by the database's clock. A job sent straight to the queue has none. */
  readonly savedAt?: string;
}

export interface JobQueue {
  send(message: JobMessage): Promise<object | void>;
  sendBatch(messages: { body: JobMessage }[]): Promise<object | void>;
}

/** A message as Cloudflare hands it over. `dead` means the queue has given up on it. */
export interface QueuedJob {
  readonly body: JobMessage;
  readonly attempts: number;
  readonly dead: boolean;
}

/** Cloudflare retries, delays and finally dead-letters whatever `run` does not finish. */
export async function consumeJobs(
  { queue, messages }: MessageBatch<JobMessage>,
  run: (job: QueuedJob) => Promise<boolean>,
) {
  const dead = isDeadLetterQueue(queue);
  await Promise.all(
    messages.map(async (message) => {
      const { body, attempts } = message;
      let finished = false;
      try {
        finished = await run({ body, attempts, dead });
      } catch (error) {
        // The other messages may be finished, so this failure must not reach the queue.
        console.error(`${body.module} job ${body.name} could not run: ${String(error)}`);
      }
      if (finished) message.ack();
      // The dead-letter consumer has its own delay.
      else if (dead) message.retry();
      else message.retry({ delaySeconds: firstRetrySeconds * 2 ** (attempts - 1) });
    }),
  );
}

export interface OwnedSchedule extends Schedule {
  readonly module: string;
  /** Runs by the clock. Otherwise staff start it by hand, as for most schedules in a preview. */
  readonly automatic: boolean;
}

/** Work for the minute check besides jobs. Whether it is due is part of the check's one query. */
export interface Chore {
  readonly due: SQL;
  readonly run: Effect.Effect<void, Error>;
}

interface Options {
  readonly database: Database["Service"];
  readonly queue: JobQueue;
  readonly environment: string;
  /** What this release runs by the clock. The list is only complete once its modules are built. */
  readonly schedules: () => readonly OwnedSchedule[];
}

/** Cloudflare accepts 128 KB in a message and 256 KB in a batch. */
const maxMessage = 120_000;
const maxBatch = 240_000;
/** Leaves time for the request that saved a job to send it. */
const sweepAfter = 30_000;
/** A failed job can hold someone's address and message, so staff have this long to deal with it. */
const keepFailures = 30 * 86_400_000;
/** The queue finishes any retry within a week, so an older row was left behind by a success. */
const keepRetrying = keepFailures + 7 * 86_400_000;

/** Names the dead-letter queue, so one consumer can tell the two apart. */
export function deadLetterQueue(queue: string) {
  return queue + deadSuffix;
}

function isDeadLetterQueue(queue: string) {
  return queue.endsWith(deadSuffix);
}

const isRefused = Schema.is(JobRefused);
const iso = (at: number) => new Date(at).toISOString();
const databaseTime = sql<string>`strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;
const size = (value: Json) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

const scheduleKey = ({ module, name }: Pick<OwnedSchedule, "module" | "name">) =>
  JSON.stringify([module, name]);

export function makeJobs({ database, queue, environment, schedules: owned }: Options) {
  const { db, run, batch } = database;

  const enqueue = <A>(send: () => Promise<A>) =>
    Effect.tryPromise({
      try: send,
      catch: (error) =>
        new JobError({ message: error instanceof Error ? error.message : "The queue failed." }),
    });

  const isSaved = (ids: readonly string[]) =>
    sql`${saved.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;

  /** Sends committed jobs. One can be sent twice after a lost reply, which every job must allow. */
  const flush = Effect.fnUntraced(function* (which: SQL | undefined) {
    for (;;) {
      const rows = yield* run(
        db.select().from(saved).where(which).orderBy(asc(saved.dueAt)).limit(100),
      );
      const chunk: { body: JobMessage }[] = [];
      let total = 0;
      for (const { id, module, name, payload, savedAt } of rows) {
        const bytes = new TextEncoder().encode(payload).length + 500;
        if (chunk.length && total + bytes > maxBatch) break;
        chunk.push({
          body: { environment, id, module, name, payload: JSON.parse(payload), savedAt },
        });
        total += bytes;
      }
      if (!chunk.length) return;
      yield* enqueue(() => queue.sendBatch(chunk));
      // A job can be saved or held again under its ID before this runs, and that row must stay.
      const sent = JSON.stringify(rows.slice(0, chunk.length).map(({ revision }) => revision));
      yield* run(
        db.delete(saved).where(sql`${saved.revision} IN (SELECT value FROM json_each(${sent}))`),
      );
      if (chunk.length === rows.length && rows.length < 100) return;
    }
  });

  const sendSaved = (revision: string) =>
    flush(eq(saved.revision, revision)).pipe(
      Effect.catch(({ message }) =>
        Effect.sync(() => console.error(`A saved job will be sent later. ${message}`)),
      ),
    );

  function encode<Payload>(name: string, codec: Schema.Codec<Payload, Json>, payload: Payload) {
    return Schema.encodeEffect(codec)(payload).pipe(
      Effect.mapError(({ message }) => new JobError({ message })),
      Effect.filterOrFail(
        (value) => size(value) <= maxMessage,
        () =>
          new JobError({ message: `The payload of ${name} is too large. Send the record's ID.` }),
      ),
    );
  }

  const jobId = (module: string, name: string, key: string) => JSON.stringify([module, name, key]);

  const forModule = (module: string): Jobs["Service"] => ({
    saveIfLost: Effect.fnUntraced(function* ({ name, payload: codec }, payload, key) {
      const value = JSON.stringify(yield* encode(name, codec, payload));
      const id = jobId(module, name, key);
      const revision = crypto.randomUUID();
      const now = yield* Clock.currentTimeMillis;
      (yield* Invocation).after(sendSaved(revision));
      return db
        .insert(saved)
        .select(
          sql`SELECT ${id}, ${module}, ${name}, ${value}, ${iso(now + sweepAfter)}, ${revision},
            ${databaseTime} WHERE NOT ${exists(
              db
                .select({ found: sql`1` })
                .from(failures)
                .where(
                  and(
                    eq(failures.id, id),
                    eq(failures.status, "retrying"),
                    gt(failures.failedAt, iso(now - lostAfter)),
                  ),
                ),
            )}`,
        )
        .onConflictDoNothing();
    }),
    retry: Effect.fnUntraced(function* (id, { name, payload: codec }, payload) {
      if (yield* retry(id, module)) return true;
      const [running] = yield* run(
        db.select({ id: failures.id }).from(failures).where(eq(failures.id, id)),
      );
      if (running) return false;
      const value = yield* encode(name, codec, payload);
      yield* enqueue(() => queue.send({ environment, id, module, name, payload: value }));
      return true;
    }),
    send: ({ name, payload: codec }, payload) =>
      Effect.flatMap(encode(name, codec, payload), (value) =>
        enqueue(() =>
          queue.send({ environment, id: crypto.randomUUID(), module, name, payload: value }),
        ),
      ),
    save: Effect.fnUntraced(function* ({ name, payload: codec }, payload, { key, at } = {}) {
      const value = yield* encode(name, codec, payload);
      const id = key === undefined ? crypto.randomUUID() : jobId(module, name, key);
      const revision = crypto.randomUUID();
      if (!at) (yield* Invocation).after(sendSaved(revision));
      const dueAt = at?.toISOString() ?? iso((yield* Clock.currentTimeMillis) + sweepAfter);
      const change = { payload: JSON.stringify(value), dueAt, revision, savedAt: databaseTime };
      return db
        .insert(saved)
        .values({ id, module, name, ...change })
        .onConflictDoUpdate({ target: saved.id, set: change });
    }),
  });

  /**
   * Puts a message back among the saved jobs, for the next live release. The queue can deliver two
   * saves of one job in either order, so the later save keeps its payload.
   */
  const hold = Effect.fnUntraced(function* (message: JobMessage) {
    const { id, module, name, payload, savedAt = "" } = message;
    const dueAt = iso(yield* Clock.currentTimeMillis);
    const revision = crypto.randomUUID();
    yield* run(
      db
        .insert(saved)
        .values({ id, module, name, payload: JSON.stringify(payload), dueAt, revision, savedAt })
        .onConflictDoUpdate({
          target: saved.id,
          set: {
            revision,
            payload: sql`CASE WHEN excluded.saved_at > ${saved.savedAt}
              THEN excluded.payload ELSE ${saved.payload} END`,
            savedAt: sql`max(${saved.savedAt}, excluded.saved_at)`,
          },
        }),
    );
  });

  /** Saves the run that is due and moves the schedule on. Only one of two overlapping checks can. */
  const startDue = Effect.fnUntraced(function* (
    { module, name }: Pick<OwnedSchedule, "module" | "name">,
    at: string,
    nextAt: string,
  ) {
    const waiting = and(
      eq(schedules.module, module),
      eq(schedules.name, name),
      eq(schedules.nextAt, at),
    );
    const payload = JSON.stringify({ scheduledAt: at, manual: false });
    const dueAt = iso(yield* Clock.currentTimeMillis);
    const [started] = yield* batch([
      db
        .insert(saved)
        .select(
          sql`SELECT ${`${module}:${name}:${at}`}, ${module}, ${`schedule:${name}`}, ${payload}, ${dueAt},
            ${crypto.randomUUID()}, ${databaseTime}
            WHERE ${exists(
              db
                .select({ found: sql`1` })
                .from(schedules)
                .where(waiting),
            )}`,
        )
        .onConflictDoNothing()
        .returning({ id: saved.id }),
      db.update(schedules).set({ nextAt, lastAt: at }).where(waiting),
    ]);
    return started.map(({ id }) => id);
  });

  /**
   * Runs every minute and needs one query when nothing is due. It compares the stored times
   * with the live release, so a release needs no step of its own to change its schedules.
   */
  const tick = Effect.fnUntraced(function* (chore?: Chore) {
    const now = yield* Clock.currentTimeMillis;
    const old = sql`failed_at <= ${iso(now - keepFailures)}
      AND (status = 'failed' OR failed_at <= ${iso(now - keepRetrying)})`;
    const rows = yield* run(
      db.all<{ module: string | null; name: string; cron: string; timeZone: string; at: string }>(
        sql`SELECT module, name, cron, time_zone AS timeZone, next_at AS at FROM jobs_schedules
          UNION ALL SELECT NULL, 'saved', '', '', '' WHERE EXISTS (
            SELECT 1 FROM jobs_saved WHERE due_at <= ${iso(now)})
          UNION ALL SELECT NULL, 'failures', '', '', '' WHERE EXISTS (
            SELECT 1 FROM jobs_failures WHERE ${old})
          UNION ALL SELECT NULL, 'chore', '', '', '' WHERE ${chore?.due ?? sql`0`}`,
      ),
    );
    const found = (table: string) =>
      rows.some(({ module, name }) => module === null && name === table);
    // First, because an unreachable queue ends this check.
    if (chore && found("chore"))
      yield* chore.run.pipe(
        // The next check tries again.
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const error = Cause.squash(cause);
            console.error(error instanceof Error ? error.message : String(error));
          }),
        ),
      );

    const stored = new Map<string, Omit<OwnedSchedule, "automatic"> & { readonly at: string }>();
    for (const { module, ...row } of rows)
      if (module !== null) stored.set(scheduleKey({ module, name: row.name }), { module, ...row });

    const changes: Statement[] = [];
    const started: string[] = [];
    for (const schedule of owned().filter(({ automatic }) => automatic)) {
      const { module, name, cron, timeZone } = schedule;
      const known = stored.get(scheduleKey(schedule));
      stored.delete(scheduleKey(schedule));
      const same = known?.cron === cron && known.timeZone === timeZone;
      if (same && known.at > iso(now)) continue;
      const nextAt = iso(nextRun(schedule, now));
      // After an outage a schedule runs once for the time it missed, then catches up.
      if (same) started.push(...(yield* startDue(schedule, known.at, nextAt)));
      else
        changes.push(
          db
            .insert(schedules)
            .values({ module, name, cron, timeZone, nextAt })
            .onConflictDoUpdate({
              target: [schedules.module, schedules.name],
              set: { cron, timeZone, nextAt },
            }),
        );
    }
    for (const { module, name } of stored.values())
      changes.push(
        db.delete(schedules).where(and(eq(schedules.module, module), eq(schedules.name, name))),
      );
    if (found("failures")) changes.push(db.delete(failures).where(old));
    const [change, ...others] = changes;
    if (change) yield* batch([change, ...others]);
    if (started.length || found("saved"))
      yield* flush(or(isSaved(started), lte(saved.dueAt, iso(now))));
  });

  const recordFailure = Effect.fnUntraced(function* (
    { id, module, name, payload }: JobMessage,
    failure: Pick<typeof failures.$inferInsert, "status" | "attempts" | "error">,
    dead = false,
  ) {
    const failedAt = iso(yield* Clock.currentTimeMillis);
    // The dead-letter queue does not repeat why the last attempt failed.
    const error = dead ? sql`${failures.error}` : failure.error;
    const attempts = dead ? sql`${failures.attempts}` : failure.attempts;
    const sent = JSON.stringify(payload);
    // A job with a key can be saved again with newer data. A later attempt can still be the older
    // message, so only a first attempt replaces what staff would send again.
    const latest = !dead && failure.attempts === 1 ? sent : sql`${failures.payload}`;
    const [recorded] = yield* run(
      db
        .insert(failures)
        .values({ id, module, name, payload: sent, ...failure, failedAt })
        .onConflictDoUpdate({
          target: failures.id,
          set: { payload: latest, status: failure.status, attempts, error, failedAt },
        })
        .returning({ error: failures.error }),
    );
    return recorded?.error ?? failure.error;
  });

  /** Runs one message. `false` asks the queue to try again. */
  const deliver = Effect.fnUntraced(function* (
    { body, attempts, dead }: QueuedJob,
    handle: (message: JobMessage, attempt: number) => Effect.Effect<void, Error>,
    gaveUp: (message: JobMessage, failure: JobFailure) => Effect.Effect<void, Error>,
  ) {
    const bury = (error: string) =>
      recordFailure(body, { status: "failed", attempts, error }, dead).pipe(
        Effect.flatMap((reason) => gaveUp(body, { id: body.id, error: reason })),
        Effect.isSuccess,
      );
    if (dead) return yield* bury("The job stopped before it could report an error.");
    const exit = yield* Effect.exit(handle(body, attempts));
    if (Exit.isSuccess(exit)) {
      yield* Effect.ignore(run(db.delete(failures).where(eq(failures.id, body.id))));
      return true;
    }
    const cause = Cause.squash(exit.cause);
    const error = cause instanceof Error ? cause.message : String(cause);
    console.error(`${body.module} job ${body.name} failed on attempt ${attempts}: ${error}`);
    if (isRefused(cause)) return yield* bury(error);
    yield* Effect.ignore(recordFailure(body, { status: "retrying", attempts, error }));
    return false;
  });

  const report = Effect.fnUntraced(function* (before?: string) {
    const cursor = before
      ? db.select().from(failures).where(eq(failures.id, before)).as("cursor")
      : undefined;
    const listed = yield* run(
      db
        .select({
          id: failures.id,
          module: failures.module,
          name: failures.name,
          status: failures.status,
          attempts: failures.attempts,
          error: failures.error,
          failedAt: failures.failedAt,
        })
        .from(failures)
        .where(
          and(
            // A local queue keeps the jobs that have not run yet here too.
            gt(failures.attempts, 0),
            cursor &&
              sql`(${failures.failedAt}, ${failures.id}) < (SELECT ${cursor.failedAt}, ${cursor.id} FROM ${cursor})`,
          ),
        )
        .orderBy(desc(failures.failedAt), desc(failures.id))
        .limit(100),
    );
    const stored = new Map(
      (yield* run(db.select().from(schedules))).map((row) => [scheduleKey(row), row]),
    );
    const now = yield* Clock.currentTimeMillis;
    const planned = owned().map(({ automatic, ...schedule }) => {
      const known = stored.get(scheduleKey(schedule));
      const same = known?.cron === schedule.cron && known.timeZone === schedule.timeZone;
      const nextAt = same ? known.nextAt : iso(nextRun(schedule, now));
      return { ...schedule, nextAt: automatic ? nextAt : null, lastAt: known?.lastAt ?? null };
    });
    return { failures: listed, schedules: planned };
  });

  /** Sends a failed job again under the same ID. */
  const retry = Effect.fnUntraced(function* (id: string, owner?: string) {
    const [row] = yield* run(
      db
        .update(failures)
        .set({ status: "retrying" })
        .where(
          and(
            eq(failures.id, id),
            eq(failures.status, "failed"),
            owner === undefined ? undefined : eq(failures.module, owner),
          ),
        )
        .returning(),
    );
    if (!row) return false;
    const { module, name } = row;
    const payload: Json = JSON.parse(row.payload);
    yield* enqueue(() => queue.send({ environment, id, module, name, payload })).pipe(
      Effect.tapError(() =>
        run(db.update(failures).set({ status: "failed" }).where(eq(failures.id, id))),
      ),
    );
    return true;
  });

  /** Deletes a failed job with its data. The queue would record a `retrying` one again. */
  const dismiss = (id: string) =>
    Effect.map(
      run(
        db
          .delete(failures)
          .where(and(eq(failures.id, id), eq(failures.status, "failed")))
          .returning({ id: failures.id }),
      ),
      ({ length }) => length > 0,
    );

  /** The number of failed jobs that wait for staff. */
  const countFailed = Effect.map(
    Effect.suspend(() =>
      run(db.select({ failed: count() }).from(failures).where(eq(failures.status, "failed"))),
    ),
    ([row]) => row?.failed ?? 0,
  );

  /** The jobs waiting for a retry, as a queue hands them over when it has given up on them. */
  const retrying = Effect.map(
    Effect.suspend(() =>
      run(
        db
          .select()
          .from(failures)
          .where(and(eq(failures.status, "retrying"), gt(failures.attempts, 0))),
      ),
    ),
    (rows) =>
      rows.map(({ id, module, name, payload, attempts }): QueuedJob => {
        const body = { environment, id, module, name, payload: JSON.parse(payload) };
        return { body, attempts, dead: true };
      }),
  );

  /** Runs a schedule now and leaves its next automatic time alone. */
  const runNow = Effect.fnUntraced(function* (module: string, name: string, id: string) {
    if (!owned().some((schedule) => schedule.module === module && schedule.name === name))
      return false;
    const payload = { scheduledAt: iso(yield* Clock.currentTimeMillis), manual: true };
    yield* enqueue(() =>
      queue.send({
        environment,
        id,
        module,
        name: `schedule:${name}`,
        payload,
      }),
    );
    return true;
  });

  return { forModule, tick, hold, deliver, report, retry, dismiss, countFailed, retrying, runNow };
}

export type JobsRuntime = ReturnType<typeof makeJobs>;
