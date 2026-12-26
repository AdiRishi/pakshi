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

const firstRetrySeconds = 20;
export const retryDelay = (attempts: number) => firstRetrySeconds * 2 ** (attempts - 1);

export interface Delivery {
  readonly message: JobMessage;
  readonly attempts: number;
  /** The queue has given up and won't bring it again. */
  readonly dead: boolean;
}

/** An error can know what to tell staff, also one that may pass. */
const saysWhy = Schema.is(Schema.Struct({ says: SaidSchema }));

/** Cloudflare or Pakshi Cloud cut off each attempt, so the job itself couldn't say why. */
const cutOff = forStaff.said("job.cutOff");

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
 * Runs one job from the queue. `false` asks the queue to bring it again. Staff can see a job that
 * failed, with the error in words, from its first failure until it succeeds.
 */
export const deliver = Effect.fn("deliver")(
  function* <Services>(
    { message, attempts, dead }: Delivery,
    run: (name: string, payload: Json) => Effect.Effect<unknown, Refusal, Services | Call>,
  ) {
    const { sql } = yield* Database;
    const request = (yield* CurrentWork)?.request ?? null;
    const { id, name, payload, shown } = message;
    const kept = JSON.stringify(shown ?? payload);
    const canRunAgain = shown === undefined ? 1 : 0;
    const record = Effect.fnUntraced(function* (
      status: "retrying" | "failed",
      error: string,
      reason: Said | null,
    ) {
      const says = reason && JSON.stringify(reason);
      const now = yield* Clock.currentTimeMillis;
      // A job with a key can be saved again with newer data, so only a first attempt replaces it.
      const isNew = Number(attempts === 1);
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain}, ${status}, ${attempts}, ${error}, ${says}, ${request}, ${now})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
          error = iif(${isNew} OR NOT is_forgotten, excluded.error, ''),
          says = iif(${isNew} OR NOT is_forgotten, excluded.says, NULL),
          request = excluded.request, failed_at = excluded.failed_at,
          payload = iif(${isNew}, excluded.payload, payload),
          can_run_again = iif(${isNew}, excluded.can_run_again, can_run_again),
          is_forgotten = iif(${isNew}, 0, is_forgotten)`;
    });
    if (dead) {
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain}, 'failed', ${attempts},
          ${"It didn't end in time."}, ${JSON.stringify(cutOff)}, ${request},
          ${yield* Clock.currentTimeMillis})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status`;
      yield* note({ outcome: "given_up" });
      return true;
    }
    const exit = yield* Effect.exit(run(name, payload));
    if (Exit.isSuccess(exit)) {
      if (attempts > 1) yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id}`;
      yield* note({ outcome: "done" });
      return true;
    }
    const error = Cause.squash(exit.cause);
    yield* log.error("A job failed", exit.cause);
    // Trying again gives the same refusal.
    const hopeless = error instanceof Refusal;
    yield* note(hopeless ? { outcome: "refused", code: error.code } : { outcome: "again" });
    yield* record(
      hopeless ? "failed" : "retrying",
      error instanceof Error ? error.message : String(error),
      saysWhy(error) ? error.says : null,
    );
    return hopeless;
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
