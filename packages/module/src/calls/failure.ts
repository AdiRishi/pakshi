import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import type { RuleBroken } from "../database/database.ts";
import type { QueueFailed } from "../jobs/jobs.ts";
import type { Refusal } from "../refusal.ts";

/** How the code of a module can fail. */
export type Failure = Refusal | RuleBroken | SqlError | QueueFailed | Schema.SchemaError;

/**
 * Keeps a refusal, and makes a defect of the rest, which the dispatcher logs. A failure of the
 * database or the queue is nothing that a caller can expect, and a broken rule that no write
 * explained is a mistake of ours.
 */
export const onlyRefusals = <Output, Services>(work: Effect.Effect<Output, Failure, Services>) =>
  Effect.catchTags(work, {
    SqlError: Effect.die,
    RuleBroken: Effect.die,
    QueueFailed: Effect.die,
    SchemaError: Effect.die,
  });
