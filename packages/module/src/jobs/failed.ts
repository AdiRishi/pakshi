import type { Said } from "@repo/definition/texts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { SqlClient } from "effect/sql/SqlClient";

import { CurrentWork } from "../log/work.ts";

interface FailedJob {
  readonly id: string;
  readonly name: string;
  /** As JSON. */
  readonly payload: string;
  readonly canRunAgain: boolean;
  readonly status: "retrying" | "failed";
  readonly attempts: number;
  readonly error: string;
  /** For staff, if the job knows. */
  readonly says: Said | null;
  /** Nobody heard from it. What an attempt before it said tells staff more. */
  readonly isCutOff?: boolean;
}

/** Writes down for staff that a job has failed. */
export const saveFailure = Effect.fnUntraced(function* (
  sql: SqlClient,
  { id, name, payload, canRunAgain, status, attempts, error, says, isCutOff = false }: FailedJob,
) {
  // A job with a key can be saved again with newer data, so only a first attempt replaces it.
  const isNew = Number(attempts === 1);
  const change = isCutOff
    ? sql`status = excluded.status`
    : sql`status = excluded.status, attempts = excluded.attempts,
        error = iif(${isNew} OR NOT is_forgotten, excluded.error, ''),
        says = iif(${isNew} OR NOT is_forgotten, excluded.says, NULL),
        request = excluded.request, failed_at = excluded.failed_at,
        payload = iif(${isNew}, excluded.payload, payload),
        can_run_again = iif(${isNew}, excluded.can_run_again, can_run_again),
        is_forgotten = iif(${isNew}, 0, is_forgotten)`;
  yield* sql`INSERT INTO pakshi_jobs_failed
      (id, name, payload, can_run_again, status, attempts, error, says, request, failed_at)
    VALUES (${id}, ${name}, ${payload}, ${Number(canRunAgain)}, ${status}, ${attempts}, ${error},
      ${says && JSON.stringify(says)}, ${(yield* CurrentWork)?.request ?? null},
      ${yield* Clock.currentTimeMillis})
    ON CONFLICT (id) DO UPDATE SET ${change}`;
});
