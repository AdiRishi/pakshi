import { jobRetries } from "@repo/definition/hosting";
import { SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import { beginWork, finishWork, type JobMessage } from "@repo/module/host";
import { type Call, CurrentWork, Database, log, note, Refusal, rowsOf } from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { CantRunAgain } from "./cant-run-again.ts";

/** In milliseconds. Each pause is twice as long as the one before. */
export const firstRetry = 20_000;
export const retryDelay = (attempts: number) => firstRetry * 2 ** (attempts - 1);

export interface Delivery {
  readonly message: JobMessage;
  readonly attempts: number;
  /**
   * Why it doesn't run any more, although it has done nothing: each attempt was cut off, or its secret
   * can't be opened.
   */
  readonly dead?: "cut_off" | "locked";
  /** Of its row, which can have been saved again meanwhile. Only a test has none. */
  readonly revision?: string;
  /** Which release saved it and when, for whoever starts it again. */
  readonly release?: number | null;
  readonly savedAt?: number | null;
}

/** An error can know what to tell staff, also one that may pass. */
const saysWhy = Schema.is(Schema.Struct({ says: SaidSchema }));

/** One that knows from when it can work, such as an email above the limit of a day. */
const comesBack = Schema.is(Schema.Struct({ againAt: Schema.Finite }));

/** Pakshi doesn't keep a secret payload, so nobody can start that job again. */
const canRunAgain = (shown: Json | undefined) => (shown === undefined ? 1 : 0);

/** What neither attempt of the job could say itself. */
const deadBecause = {
  cut_off: { error: "It didn't end in time.", says: forStaff.said("job.cutOff") },
  locked: { error: "The site has another key now.", says: forStaff.said("job.locked") },
} as const;

const isCurrent = Effect.fnUntraced(function* (id: string, revision: string) {
  const { sql } = yield* Database;
  const found = yield* sql`SELECT 1 FROM pakshi_jobs WHERE id = ${id} AND revision = ${revision}`;
  return found.length > 0;
});

const readRequest = rowsOf(Schema.Struct({ request: Schema.NullOr(Schema.String) }));
/** All attempts of a job have one ID, so the one that Studio shows finds each of them in the log. */
const requestOf = Effect.fnUntraced(function* ({ message, attempts }: Delivery) {
  const { sql } = yield* Database;
  const [before] =
    attempts > 1
      ? yield* readRequest(sql`SELECT request FROM pakshi_jobs_failed WHERE id = ${message.id}`)
      : [];
  return before?.request ?? crypto.randomUUID();
});

/**
 * Runs one job. `false` asks for another attempt, and `againAt` for one at that time, however often. Staff can see a job that failed, with the error in
 * words, from its first failure until it succeeds.
 */
export const deliver = Effect.fn("deliver")(
  function* <Services>(
    { message, attempts, dead, revision, release = null, savedAt = null }: Delivery,
    run: (name: string, payload: Json) => Effect.Effect<unknown, Refusal, Services | Call>,
  ) {
    const { sql } = yield* Database;
    const request = (yield* CurrentWork)?.request ?? null;
    const { id, name, payload, shown } = message;
    const kept = JSON.stringify(shown ?? payload);
    const record = Effect.fnUntraced(function* (
      status: "retrying" | "failed",
      error: string,
      reason: Said | null,
      canRunAgain: 0 | 1,
    ) {
      const says = reason && JSON.stringify(reason);
      const now = yield* Clock.currentTimeMillis;
      // A job with a key can be saved again with newer data, so only a first attempt replaces it.
      const isNew = Number(attempts === 1);
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at, release, saved_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain}, ${status}, ${attempts}, ${error}, ${says}, ${request}, ${now}, ${release}, ${savedAt})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
          error = iif(${isNew} OR NOT is_forgotten, excluded.error, ''),
          says = iif(${isNew} OR NOT is_forgotten, excluded.says, NULL),
          request = excluded.request, failed_at = excluded.failed_at,
          payload = iif(${isNew}, excluded.payload, payload),
          release = excluded.release, saved_at = excluded.saved_at,
          can_run_again = min(excluded.can_run_again, iif(${isNew}, 1, can_run_again)),
          is_forgotten = iif(${isNew}, 0, is_forgotten)`;
    });
    if (dead) {
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at, release, saved_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain(shown)}, 'failed', ${attempts},
          ${deadBecause[dead].error}, ${JSON.stringify(deadBecause[dead].says)}, ${request},
          ${yield* Clock.currentTimeMillis}, ${release}, ${savedAt})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status, failed_at = excluded.failed_at`;
      yield* note({ outcome: "given_up" });
      return true;
    }
    const exit = yield* Effect.exit(run(name, payload));
    if (Exit.isSuccess(exit)) {
      yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id}`;
      yield* note({ outcome: "done" });
      return true;
    }
    const error = Cause.squash(exit.cause);
    yield* log.error("A job failed", exit.cause);
    // Trying again gives the same refusal, and somebody has to look at the rest after some hours.
    const isLast = attempts > jobRetries;
    const isGone = error instanceof CantRunAgain;
    const waits = comesBack(error) ? { againAt: error.againAt } : null;
    const hopeless = error instanceof Refusal || isGone || (isLast && !waits);
    yield* note(
      error instanceof Refusal
        ? { outcome: "refused", code: error.code }
        : { outcome: hopeless ? "given_up" : "again" },
    );
    // What is saved under its name now is newer, and it says itself how it goes.
    if (revision !== undefined && !(yield* isCurrent(id, revision))) return hopeless;
    yield* record(
      hopeless ? "failed" : "retrying",
      error instanceof Error ? error.message : String(error),
      saysWhy(error) ? error.says : null,
      isGone ? 0 : canRunAgain(shown),
    );
    return waits ?? hopeless;
  },
  (effect, delivery) =>
    Effect.gen(function* () {
      const began = yield* Clock.currentTimeMillis;
      const finished = yield* effect;
      yield* finishWork({ ms: (yield* Clock.currentTimeMillis) - began });
      return finished;
    }).pipe(
      Effect.provideServiceEffect(
        CurrentWork,
        Effect.map(requestOf(delivery), (request) =>
          beginWork(request, { job: delivery.message.name, attempt: delivery.attempts }),
        ),
      ),
    ),
);
