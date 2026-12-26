import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Database, type RuleBroken } from "../database/database.ts";
import { isOneOf } from "../database/rows.ts";
import { CurrentWork } from "../log/work.ts";

/** One attempt of a job. The same job can run twice, so every job must allow that. */
export interface JobMessage {
  readonly id: string;
  readonly name: string;
  readonly payload: Json;
  /** For a secret payload: what the database keeps in its place. */
  readonly shown?: Json;
}

export interface JobWith<Payload> {
  readonly _tag: string;
  readonly payloadSchema: Schema.Codec<Payload, unknown>;
}

interface Timing {
  /** Saving again under the same key replaces the job that is still waiting. */
  readonly key?: string;
  readonly at?: Date;
}

/** Work that happens after the answer. The site's object does it, from a table of its database. */
export class Jobs extends Context.Service<
  Jobs,
  {
    /** Saves it now. Use it when nothing else in the database has to match. */
    readonly send: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
    ) => Effect.Effect<void, SqlError>;
    /**
     * Saves one whose payload nobody else may read, such as a code for signing in. It is never in the
     * database, so staff see `shown` if it fails, and nobody can start it again. If the site's object
     * starts anew before it ran, it is lost and counts as failed.
     */
    readonly saveSecret: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      shown: Json,
    ) => Effect.Effect<void, SqlError>;
    /** The payload of a secret job, or `undefined` if it was lost. Nobody gets it a second time. */
    readonly secretOf: (id: string) => Json | undefined;
    /** Forgets it once the job is over. */
    readonly forgetSecret: (id: string) => void;
    /**
     * Gives you a statement for the batch that makes the change, so that both are saved or neither
     * is. The job runs after the answer, or at `at`.
     */
    readonly save: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      timing?: Timing,
    ) => Effect.Effect<Statement<object>>;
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
    readonly runAgain: (ids: readonly string[]) => Effect.Effect<void, RuleBroken | SqlError>;
  }
>()("@repo/module/Jobs") {
  static readonly layer = Layer.effect(
    Jobs,
    Effect.suspend(() => make),
  );
}

const idOf = ({ _tag }: { readonly _tag: string }, key: string) => `${_tag}:${key}`;

const make = Effect.gen(function* () {
  const { sql, batch } = yield* Database;
  const secrets = new Map<string, Json>();

  // A payload that doesn't fit its own schema is a mistake in the module.
  const encode = <Payload>({ payloadSchema }: JobWith<Payload>, payload: Payload) =>
    Schema.encodeEffect(Schema.toCodecJson(payloadSchema))(payload).pipe(Effect.orDie);

  const save: Jobs["Service"]["save"] = Effect.fnUntraced(function* (
    job,
    payload,
    { key, at } = {},
  ) {
    const id = key === undefined ? crypto.randomUUID() : idOf(job, key);
    const dueAt = at?.getTime() ?? (yield* Clock.currentTimeMillis);
    const value = JSON.stringify(yield* encode(job, payload));
    // One that runs now goes on, and its end must not take the new one away.
    return sql`INSERT INTO pakshi_jobs (id, name, payload, due_at, revision)
        VALUES (${id}, ${job._tag}, ${value}, ${dueAt}, ${crypto.randomUUID()})
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, due_at = excluded.due_at,
          revision = excluded.revision, attempts = 0, runner = NULL`;
  });

  return Jobs.of({
    save,
    send: Effect.fnUntraced(function* (job, payload) {
      yield* yield* save(job, payload);
    }),
    saveSecret: Effect.fnUntraced(function* (job, payload, shown) {
      const id = crypto.randomUUID();
      const secret = yield* encode(job, payload);
      yield* sql`INSERT INTO pakshi_jobs (id, name, payload, is_secret, due_at, revision)
        VALUES (${id}, ${job._tag}, ${JSON.stringify(shown)}, 1,
          ${yield* Clock.currentTimeMillis}, ${id})`;
      secrets.set(id, secret);
    }),
    secretOf: (id) => secrets.get(id),
    forgetSecret: (id) => void secrets.delete(id),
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
          failed_at = excluded.failed_at`;
    }),
    forgetFailure: (job, { key }) =>
      sql`DELETE FROM pakshi_jobs_failed WHERE id = ${idOf(job, key)}`,
    runAgain: Effect.fnUntraced(function* (ids) {
      const these = isOneOf(sql, "id", ids);
      yield* batch([
        sql`INSERT INTO pakshi_jobs (id, name, payload, due_at, revision)
          SELECT id, name, payload, ${yield* Clock.currentTimeMillis}, ${crypto.randomUUID()}
          FROM pakshi_jobs_failed WHERE ${these} ON CONFLICT (id) DO NOTHING`,
        sql`DELETE FROM pakshi_jobs_failed WHERE ${these}`,
      ]);
    }),
  });
});
