import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Call } from "../calls/call.ts";
import { Database, type RuleBroken } from "../database/database.ts";
import { isOneOf, rowsOf } from "../database/rows.ts";
import { CurrentWork } from "../log/work.ts";
import { afterActivation } from "../releases.ts";
import { lock, unlock } from "../secrets.ts";
import { payloadVersion } from "./version.ts";

/** One attempt of a job. The same job can run twice, so every job must allow that. */
export interface JobMessage {
  readonly payloadVersion: string;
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

const Outstanding = Schema.Struct({
  key: Schema.String,
  failedAt: Schema.NullOr(Schema.Int),
});
const readOutstanding = rowsOf(Outstanding);

interface JobsOptions {
  readonly versions?: ReadonlyMap<string, string>;
  /** Locks the payloads that nobody else may read. */
  readonly secret: Redacted.Redacted;
  /** Starts what is due now. `null` where a test or a developer's computer does the jobs itself. */
  readonly begin: (() => void) | null;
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
     * Saves one whose payload nobody else may read, such as a code for signing in. The database only
     * has it locked. Staff see `shown` if it fails, and nobody can start it again. It has places of its
     * own, so other work never holds it up.
     */
    readonly saveSecret: <Payload>(
      job: JobWith<Payload>,
      payload: Payload,
      shown: Json,
    ) => Effect.Effect<string, SqlError>;
    /** The payload of a secret job, or `null` if the site has another key by now. */
    readonly openSecret: (locked: string) => Json | null;
    /**
     * Waits some seconds for the first attempt of a job, for somebody who looks at a page meanwhile.
     * `false` if it failed or takes longer. The change that saved it has to be over.
     */
    readonly isDoneSoon: (id: string) => Effect.Effect<boolean, SqlError>;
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
    /**
     * The jobs of a kind that aren't done, by the key that each was saved under, also those that only
     * staff can start again. Keep what such a job reads for as long as it is here. One that is done or
     * that staff dismissed isn't. `failedAt` is `null` while it is tried again by itself.
     */
    readonly outstanding: (job: {
      readonly _tag: string;
    }) => Effect.Effect<readonly (typeof Outstanding.Type)[], SqlError>;
    /** Starts jobs again that were given up. One that waits under the same key is newer, and stays. */
    readonly runAgain: (ids: readonly string[]) => Effect.Effect<void, RuleBroken | SqlError>;
  }
>()("@repo/module/Jobs") {
  static readonly layer = (options: JobsOptions) =>
    Layer.effect(
      Jobs,
      Effect.suspend(() => make(options)),
    );
}

/** The release for which somebody works now, or `null` for work that belongs to none. */
const currentRelease = Effect.map(
  Effect.serviceOption(Call),
  Option.match({ onNone: () => null, onSome: ({ release }) => release.number }),
);

export const jobId = ({ _tag }: { readonly _tag: string }, key: string) => `${_tag}:${key}`;

const pause = "100 millis";
/** Together some seconds. Nobody waits longer for a page. */
const mostPauses = 60;
const readState = rowsOf(Schema.Struct({ attempts: Schema.Int, running: Schema.BooleanFromBit }));
const readLocked = Schema.decodeSync(Schema.fromJsonString(Schema.Json));

const make = Effect.fnUntraced(function* ({ secret: key, begin, versions }: JobsOptions) {
  const versionOf = <Payload>(job: JobWith<Payload>) =>
    versions?.get(job._tag) ?? payloadVersion(job.payloadSchema);
  const { sql, batch } = yield* Database;

  // A payload that doesn't fit its own schema is a mistake in the module.
  const encode = <Payload>({ payloadSchema }: JobWith<Payload>, payload: Payload) =>
    Schema.encodeEffect(Schema.toCodecJson(payloadSchema))(payload).pipe(Effect.orDie);

  const save: Jobs["Service"]["save"] = Effect.fnUntraced(function* (
    job,
    payload,
    { key, at } = {},
  ) {
    const id = key === undefined ? crypto.randomUUID() : jobId(job, key);
    const now = yield* Clock.currentTimeMillis;
    const dueAt = at?.getTime() ?? now;
    const value = JSON.stringify(yield* encode(job, payload));
    // One that runs now goes on, and its end must not take the new one away.
    return sql`INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision, release, saved_at)
        VALUES (${id}, ${job._tag}, ${value}, ${versionOf(job)}, ${dueAt}, ${crypto.randomUUID()},
          ${yield* currentRelease}, ${afterActivation(sql, now)})
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, payload_version = excluded.payload_version, due_at = excluded.due_at,
          revision = excluded.revision, release = excluded.release, saved_at = excluded.saved_at,
          attempts = 0, failures = 0, state = 'waiting', lease_until = NULL, was_cut_off = 0`;
  });

  return Jobs.of({
    save,
    send: Effect.fnUntraced(function* (job, payload) {
      yield* yield* save(job, payload);
    }),
    saveSecret: Effect.fnUntraced(function* (job, payload, shown) {
      const id = crypto.randomUUID();
      const secret = lock(key, JSON.stringify(yield* encode(job, payload)));
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO pakshi_jobs
        (id, name, payload, payload_version, secret, due_at, revision, release, saved_at)
        VALUES (${id}, ${job._tag}, ${JSON.stringify(shown)}, ${versionOf(job)}, ${secret}, ${now}, ${id},
          ${yield* currentRelease}, ${afterActivation(sql, now)})`;
      return id;
    }),
    openSecret: (locked) => {
      const text = unlock(key, locked);
      return text === null ? null : readLocked(text);
    },
    isDoneSoon: Effect.fnUntraced(function* (id) {
      if (!begin) return true;
      begin();
      for (let pauses = 0; pauses < mostPauses; pauses += 1) {
        yield* Effect.sleep(pause);
        const [found] = yield* readState(
          sql`SELECT attempts, state = 'running' AS running FROM pakshi_jobs WHERE id = ${id}`,
        );
        if (!found)
          return (yield* sql`SELECT 1 FROM pakshi_jobs_failed WHERE id = ${id}`).length === 0;
        if (found.attempts > 0 && !found.running) return false;
      }
      return false;
    }),
    giveUp: Effect.fnUntraced(function* (job, payload, { key, error, says, canRunAgain }) {
      const value = JSON.stringify(yield* encode(job, payload));
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO pakshi_jobs_failed
        (id, revision, name, payload, payload_version, can_run_again, status, attempts, error, says, request, failed_at,
          release, saved_at)
        VALUES (${jobId(job, key)}, ${crypto.randomUUID()}, ${job._tag}, ${value}, ${versionOf(job)}, ${canRunAgain ? 1 : 0}, 'failed', 1,
          ${error}, ${says && JSON.stringify(says)}, ${(yield* CurrentWork)?.request ?? null},
          ${now}, ${yield* currentRelease}, ${afterActivation(sql, now)})
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, payload_version = excluded.payload_version, revision = excluded.revision, attempts = 1,
          can_run_again = excluded.can_run_again, status = excluded.status,
          error = excluded.error, says = excluded.says, request = excluded.request,
          failed_at = excluded.failed_at, is_forgotten = 0, release = excluded.release,
          saved_at = excluded.saved_at`;
    }),
    forgetFailure: (job, { key }) =>
      sql`DELETE FROM pakshi_jobs_failed WHERE id = ${jobId(job, key)}`,
    outstanding: (job) =>
      readOutstanding(sql`SELECT substr(id, ${jobId(job, "").length + 1}) AS key,
          iif(f.status = 'failed' AND j.id IS NULL, f.failed_at, NULL) AS failedAt
        FROM (SELECT id FROM pakshi_jobs WHERE name = ${job._tag}
          UNION SELECT id FROM pakshi_jobs_failed WHERE name = ${job._tag} AND can_run_again = 1)
        LEFT JOIN pakshi_jobs j USING (id) LEFT JOIN pakshi_jobs_failed f USING (id)`),
    runAgain: Effect.fnUntraced(function* (ids) {
      const these = isOneOf(sql, "id", ids);
      yield* batch([
        sql`INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision, release, saved_at)
          SELECT id, name, payload, payload_version, ${yield* Clock.currentTimeMillis}, ${crypto.randomUUID()},
            release, saved_at
          FROM pakshi_jobs_failed WHERE ${these} ON CONFLICT (id) DO NOTHING`,
        sql`DELETE FROM pakshi_jobs_failed WHERE ${these}`,
      ]);
    }),
  });
});
