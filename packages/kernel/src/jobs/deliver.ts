import { jobRetries } from "@repo/definition/hosting";
import { SaidSchema } from "@repo/definition/schema";
import type { Said } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import { beginWork, finishWork, type JobMessage } from "@repo/module/host";
import {
  type Call,
  CantRunAgain,
  CurrentWork,
  Database,
  log,
  note,
  Refusal,
  type RetryJob,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { forStaff } from "../texts/staff/index.ts";

/** In milliseconds. Each pause is twice as long as the one before. */
export const firstRetry = 20_000;

export interface Delivery {
  readonly message: JobMessage;
  readonly attempts: number;
  readonly dead?: "cut_off" | "locked";
  readonly claim?: {
    readonly current: Statement<object>;
    readonly failures: number;
    readonly revision: string;
  };
  /** Which release saved it and when, for whoever starts it again. */
  readonly release?: number | null;
  readonly savedAt?: number | null;
}

/** An error can know what to tell staff, also one that may pass. */
const saysWhy = Schema.is(Schema.Struct({ says: SaidSchema }));

const deadBecause = {
  cut_off: { error: "It didn't end in time.", says: forStaff.said("job.cutOff") },
  locked: { error: "The site has another key now.", says: forStaff.said("job.locked") },
} as const;

const readRequest = rowsOf(Schema.Struct({ request: Schema.NullOr(Schema.String) }));
/** All attempts of a job have one ID, so the one that Studio shows finds each of them in the log. */
const requestOf = Effect.fnUntraced(function* ({ message, attempts, claim }: Delivery) {
  const { sql } = yield* Database;
  const [before] =
    attempts > 1
      ? yield* readRequest(
          sql`SELECT request FROM pakshi_jobs_failed WHERE id = ${message.id} AND revision = ${claim?.revision ?? message.id}`,
        )
      : [];
  return before?.request ?? crypto.randomUUID();
});

type Outcome =
  | { readonly status: "done" }
  | {
      readonly status: "failed" | "retrying";
      readonly error: string;
      readonly says: Said | null;
      readonly canRunAgain: boolean;
      readonly againAt?: number;
    };

const complete = Effect.fnUntraced(function* (
  { message, claim, attempts, release = null, savedAt = null }: Delivery,
  outcome: Outcome,
) {
  const { sql } = yield* Database;
  const { id, name, payload, shown } = message;
  const now = yield* Clock.currentTimeMillis;
  if (claim) {
    const changed =
      outcome.status === "retrying"
        ? yield* sql`UPDATE pakshi_jobs SET state = 'waiting', lease_until = NULL, was_cut_off = 0,
          failures = ${outcome.againAt === undefined ? claim.failures + 1 : 0},
          due_at = ${outcome.againAt ?? now + firstRetry * 2 ** claim.failures}
          WHERE ${claim.current} RETURNING id`
        : yield* sql`DELETE FROM pakshi_jobs WHERE ${claim.current} RETURNING id`;
    if (!changed.length) {
      // A successful retry can schedule its next step under the same key.
      if (outcome.status === "done" && attempts > 1)
        yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id} AND revision = ${claim.revision}
          AND status = 'retrying' AND attempts < ${attempts}`;
      return "superseded" as const;
    }
  }
  if (outcome.status === "done") {
    yield* sql`DELETE FROM pakshi_jobs_failed WHERE id = ${id}`;
    return outcome.status;
  }
  const request = (yield* CurrentWork)?.request ?? null;
  const isSecret = shown !== undefined;
  const kept = JSON.stringify(isSecret ? shown : payload);
  const says = outcome.says && JSON.stringify(outcome.says);
  const canRetry = Number(outcome.canRunAgain && !isSecret);
  const revision = claim?.revision ?? id;
  const sameRevision = sql`pakshi_jobs_failed.revision = excluded.revision`;
  const forgotten = sql`(${sameRevision} AND pakshi_jobs_failed.is_forgotten)`;
  yield* sql`INSERT INTO pakshi_jobs_failed (
      id, revision, name, payload, payload_version, can_run_again, status, attempts, error, says, request,
      failed_at, release, saved_at)
    VALUES (${id}, ${revision}, ${name}, ${kept}, ${message.payloadVersion}, ${canRetry}, ${outcome.status}, ${attempts},
      ${outcome.error}, ${says}, ${request}, ${now}, ${release}, ${savedAt})
    ON CONFLICT (id) DO UPDATE SET
      payload_version = excluded.payload_version, revision = excluded.revision, status = excluded.status, failed_at = excluded.failed_at,
      attempts = excluded.attempts, request = excluded.request,
      release = excluded.release, saved_at = excluded.saved_at,
      error = iif(${forgotten}, '', excluded.error),
      says = iif(${forgotten}, NULL, excluded.says),
      payload = iif(${sameRevision}, payload, excluded.payload),
      can_run_again = min(excluded.can_run_again, iif(${sameRevision}, can_run_again, 1)),
      is_forgotten = ${forgotten}`;
  return outcome.status;
}, transaction);

export const deliver = Effect.fn("deliver")(
  function* <Services>(
    delivery: Delivery,
    run: (
      name: string,
      payload: Json,
    ) => Effect.Effect<unknown, Refusal | RetryJob, Services | Call>,
  ) {
    const { message, attempts, claim, dead } = delivery;
    if (dead) {
      yield* note({ outcome: "given_up" });
      return yield* complete(delivery, {
        status: "failed",
        ...deadBecause[dead],
        canRunAgain: true,
      });
    }
    const exit = yield* Effect.exit(run(message.name, message.payload));
    if (Exit.isSuccess(exit)) {
      yield* note({ outcome: "done" });
      return yield* complete(delivery, { status: "done" });
    }
    const failure = Cause.findError(exit.cause);
    const error = failure._tag === "Success" ? failure.success : Cause.squash(failure.failure);
    const requested =
      failure._tag === "Success" && failure.success._tag === "RetryJob"
        ? failure.success.againAt
        : undefined;
    yield* log.error("A job failed", exit.cause);
    const againAt =
      requested !== undefined && requested > (yield* Clock.currentTimeMillis)
        ? requested
        : undefined;
    const exhausted = (claim?.failures ?? attempts - 1) >= jobRetries;
    const isGone = error instanceof CantRunAgain;
    const terminal = error instanceof Refusal || isGone || (exhausted && againAt === undefined);
    yield* note(
      error instanceof Refusal
        ? { outcome: "refused", code: error.code }
        : { outcome: terminal ? "given_up" : "again" },
    );
    return yield* complete(delivery, {
      status: terminal ? "failed" : "retrying",
      error: error instanceof Error ? error.message : String(error),
      says: saysWhy(error) ? error.says : null,
      canRunAgain: !isGone,
      ...(againAt !== undefined && { againAt }),
    });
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
