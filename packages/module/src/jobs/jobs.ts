import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "../calls/call.ts";
import { Database, type RuleBroken } from "../database/database.ts";
import { isOneOf } from "../database/rows.ts";
import { CurrentWork, log } from "../log/work.ts";

/** A job on its way. It can arrive twice, so every job must allow that. */
export interface JobMessage {
  readonly id: string;
  readonly name: string;
  readonly payload: Json;
  /** For a secret payload: what the database keeps in its place if the job fails. */
  readonly shown?: Json;
}
export const JobMessage: Schema.Codec<JobMessage> = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  payload: Schema.Json,
  shown: Schema.optionalKey(Schema.Json),
});

export interface JobQueue {
  readonly sendBatch: (
    messages: readonly { readonly body: JobMessage }[],
  ) => Promise<object | void>;
}

export class QueueFailed extends Schema.TaggedError<QueueFailed, { readonly brand: unique symbol }>(
  "@repo/module/QueueFailed",
)("QueueFailed", { cause: Schema.Defect() }) {}

export interface JobWith<Payload> {
  readonly _tag: string;
  readonly payloadSchema: Schema.Codec<Payload, unknown>;
}

interface Timing {
  /** Saving again under the same key replaces the job that is still waiting. */
  readonly key?: string;
  readonly at?: Date;
}

/** Work that happens after the answer, through Cloudflare Queues. */
export class Jobs extends Context.Service<
  Jobs,
  {
    /** Sends it now. Use it when nothing in the database has to match. */
    readonly send: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
    ) => Effect.Effect<void, QueueFailed>;
    /**
     * Sends one whose payload nobody else may read, such as a code for signing in. It is never in the
     * database, so staff see `shown` if it fails, and nobody can start it again.
     */
    readonly sendSecret: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      shown: Json,
    ) => Effect.Effect<void, QueueFailed>;
    /**
     * Gives you a statement for the batch that makes the change, so that both are saved or neither
     * is. The job goes to the queue after the answer, or at `at`.
     */
    readonly save: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      timing?: Timing,
    ) => Effect.Effect<Statement<object>, never, Call>;
    /**
     * Lets staff see work that failed somewhere else, with the reason for people if there is one. The
     * job runs once they start it again.
     */
    readonly giveUp: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      reason: {
        readonly key: string;
        readonly error: string;
        readonly says: Said | null;
        readonly canRunAgain: boolean;
      },
    ) => Effect.Effect<void, SqlError>;
    /**
     * For the batch that saves a job again under the same key, because somebody wants another try.
     * Staff then don't see the last failure any more.
     */
    readonly forgetFailure: (
      job: { readonly _tag: string },
      timing: { readonly key: string },
    ) => Statement<object>;
    /** Starts jobs again that were given up. One that waits under the same key is newer, and stays. */
    readonly runAgain: (ids: readonly string[]) => Effect.Effect<void, RuleBroken | SqlError, Call>;
    /** Sends the saved jobs that are due. The clock calls it, for those that were left behind. */
    readonly sweep: Effect.Effect<void, QueueFailed | SqlError | Schema.SchemaError>;
  }
>()("@repo/module/Jobs") {
  static readonly layer = (queue: JobQueue) => Layer.effect(Jobs, make(queue));
}

/** Leaves time for the request that saved a job to send it itself. */
export const sweepAfter = 30_000;
/** Cloudflare takes 100 messages and 256 KB at a time. */
const batchSize = 100;
const batchBytes = 240_000;

const Saved = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  payload: Schema.String,
  revision: Schema.String,
});

const readPayload = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

const idOf = ({ _tag }: { readonly _tag: string }, key: string) => `${_tag}:${key}`;

const make = Effect.fnUntraced(function* (queue: JobQueue) {
  const { sql, batch } = yield* Database;

  const enqueue = (jobs: readonly JobMessage[]) =>
    Effect.tryPromise({
      try: () => queue.sendBatch(jobs.map((body) => ({ body }))),
      catch: (cause) => new QueueFailed({ cause }),
    });

  const readDue = SqlSchema.findAll({
    Request: Schema.Struct({ now: Schema.Int, revision: Schema.NullOr(Schema.String) }),
    Result: Saved,
    execute: ({ now, revision }) =>
      revision === null
        ? sql`SELECT id, name, payload, revision FROM pakshi_jobs_saved
            WHERE due_at <= ${now} ORDER BY due_at LIMIT ${batchSize}`
        : sql`SELECT id, name, payload, revision FROM pakshi_jobs_saved
            WHERE revision = ${revision} LIMIT ${batchSize}`,
  });

  const flush = Effect.fnUntraced(function* (revision: string | null) {
    for (;;) {
      const rows = yield* readDue({ now: yield* Clock.currentTimeMillis, revision });
      let bytes = 0;
      const fitting = rows.filter(({ payload }, index) => {
        bytes += payload.length * 3 + 500;
        return index === 0 || bytes <= batchBytes;
      });
      if (!fitting.length) return;
      yield* enqueue(
        fitting.map(({ id, name, payload }) => ({ id, name, payload: readPayload(payload) })),
      );
      // It may have been saved again under its ID in the meantime, and that one must stay.
      yield* sql`DELETE FROM pakshi_jobs_saved
        WHERE ${sql.in(
          "revision",
          fitting.map((row) => row.revision),
        )}`;
      if (rows.length < batchSize && fitting.length === rows.length) return;
    }
  });

  /** Sends it after the answer. If that fails, the clock does it. */
  const flushSoon = Effect.fnUntraced(function* (revision: string) {
    (yield* Call).after(
      flush(revision).pipe(
        Effect.catchCause((cause) => log.warning("A saved job is sent later", cause)),
      ),
    );
  });

  // A payload that doesn't fit its own schema is a mistake in the module.
  const encode = <Payload>({ payloadSchema }: JobWith<Payload>, payload: Payload) =>
    Schema.encodeEffect(Schema.toCodecJson(payloadSchema))(payload).pipe(Effect.orDie);

  return Jobs.of({
    send: Effect.fnUntraced(function* (job, payload) {
      yield* enqueue([
        { id: crypto.randomUUID(), name: job._tag, payload: yield* encode(job, payload) },
      ]);
    }),
    sendSecret: Effect.fnUntraced(function* (job, payload, shown) {
      yield* enqueue([
        { id: crypto.randomUUID(), name: job._tag, payload: yield* encode(job, payload), shown },
      ]);
    }),
    save: Effect.fnUntraced(function* (job, payload, { key, at } = {}) {
      const revision = crypto.randomUUID();
      const id = key === undefined ? crypto.randomUUID() : idOf(job, key);
      const dueAt = at?.getTime() ?? (yield* Clock.currentTimeMillis) + sweepAfter;
      const value = JSON.stringify(yield* encode(job, payload));
      if (!at) yield* flushSoon(revision);
      return sql`INSERT INTO pakshi_jobs_saved (id, name, payload, due_at, revision)
        VALUES (${id}, ${job._tag}, ${value}, ${dueAt}, ${revision})
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, due_at = excluded.due_at,
          revision = excluded.revision`;
    }),
    giveUp: Effect.fnUntraced(function* (job, payload, { key, error, says, canRunAgain }) {
      const value = JSON.stringify(yield* encode(job, payload));
      yield* sql`INSERT INTO pakshi_jobs_failed
        (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at)
        VALUES (${idOf(job, key)}, ${job._tag}, ${value}, ${canRunAgain ? 1 : 0}, 'failed', 1,
          ${error}, ${says && JSON.stringify(says)}, ${(yield* CurrentWork)?.request ?? null},
          ${yield* Clock.currentTimeMillis})
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload,
          can_run_again = excluded.can_run_again, status = excluded.status,
          error = excluded.error, says = excluded.says, request = excluded.request,
          failed_at = excluded.failed_at, is_forgotten = 0`;
    }),
    forgetFailure: (job, { key }) =>
      sql`DELETE FROM pakshi_jobs_failed WHERE id = ${idOf(job, key)}`,
    runAgain: Effect.fnUntraced(function* (ids) {
      const these = isOneOf(sql, "id", ids);
      const revision = crypto.randomUUID();
      yield* batch([
        sql`INSERT INTO pakshi_jobs_saved (id, name, payload, due_at, revision)
          SELECT id, name, payload, ${(yield* Clock.currentTimeMillis) + sweepAfter}, ${revision}
          FROM pakshi_jobs_failed WHERE ${these} ON CONFLICT (id) DO NOTHING`,
        sql`DELETE FROM pakshi_jobs_failed WHERE ${these}`,
      ]);
      yield* flushSoon(revision);
    }),
    sweep: flush(null),
  });
});
