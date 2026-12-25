import type { Json } from "@repo/definition";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { Database } from "../database/database.ts";
import { Refusal } from "../refusal.ts";
import { Words } from "../words.ts";
import type { JobMessage } from "./jobs.ts";

const firstRetrySeconds = 20;
export const retryDelay = (attempts: number) => firstRetrySeconds * 2 ** (attempts - 1);

export interface Delivery {
  readonly message: JobMessage;
  readonly attempts: number;
  /** The queue has given up and won't bring it again. */
  readonly dead: boolean;
}

/** An error can know why in words for staff, also one that may pass. */
const hasWords = Schema.is(Schema.Struct({ words: Words }));

/** Cloudflare or Pakshi Cloud cut off each attempt, so the job itself couldn't say why. */
const cutOff: Words = {
  en: "It took too long, so it was stopped each time.",
  fr: "Cela durait trop longtemps et a été arrêté à chaque fois.",
};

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
    const { id, name, payload, shown } = message;
    const kept = JSON.stringify(shown ?? payload);
    const canRunAgain = shown === undefined ? 1 : 0;
    const record = Effect.fnUntraced(function* (
      status: "retrying" | "failed",
      error: string,
      reason: Words | null,
    ) {
      const words = reason && JSON.stringify(reason);
      const now = yield* Clock.currentTimeMillis;
      // A job with a key can be saved again with newer data, so only a first attempt replaces it.
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, words, failed_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain}, ${status}, ${attempts}, ${error}, ${words}, ${now})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status, attempts = excluded.attempts,
          error = excluded.error, words = excluded.words, failed_at = excluded.failed_at,
          payload = CASE WHEN ${attempts} = 1 THEN excluded.payload ELSE payload END`;
    });
    if (dead) {
      yield* sql`INSERT INTO pakshi_jobs_failed (id, name, payload, can_run_again, status, attempts, error, words, failed_at)
        VALUES (${id}, ${name}, ${kept}, ${canRunAgain}, 'failed', ${attempts},
          ${"It didn't end in time."}, ${JSON.stringify(cutOff)}, ${yield* Clock.currentTimeMillis})
        ON CONFLICT (id) DO UPDATE SET status = excluded.status`;
      return true;
    }
    const exit = yield* Effect.exit(run(name, payload));
    if (Exit.isSuccess(exit)) {
      if (attempts > 1) yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id}`;
      return true;
    }
    const error = Cause.squash(exit.cause);
    yield* Effect.logError("A job failed", exit.cause);
    // Trying again gives the same refusal.
    const hopeless = error instanceof Refusal;
    yield* record(
      hopeless ? "failed" : "retrying",
      error instanceof Error ? error.message : String(error),
      hasWords(error) ? error.words : null,
    );
    return hopeless;
  },
  (effect, { message, attempts }) =>
    Effect.annotateLogs(effect, { job: message.name, jobId: message.id, attempt: attempts }),
);
