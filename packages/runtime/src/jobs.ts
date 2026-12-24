import type { Json } from "@repo/protocol";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Statement } from "./database.js";
import type { Invocation, InvocationServices } from "./invocation.js";

/** Background work with a permanent name. Pending messages refer to it. */
export interface Job<Payload> {
  readonly name: string;
  readonly payload: Schema.Codec<Payload, Json>;
}

export function defineJob<Payload>(
  name: string,
  payload: Schema.Codec<Payload, Json>,
): Job<Payload> {
  return { name, payload };
}

export interface Delivery {
  /** Stays the same when the job runs again. */
  readonly id: string;
  readonly attempt: number;
}

export class JobError extends Schema.TaggedError<JobError, { readonly brand: unique symbol }>()(
  "JobError",
  {
    message: Schema.String,
  },
) {}

export class Jobs extends Context.Service<
  Jobs,
  {
    /** Hands the job to the queue. */
    readonly send: <Payload>(job: Job<Payload>, payload: Payload) => Effect.Effect<void, JobError>;
    /**
     * Returns a statement for the batch that commits the change this job follows.
     * The Runtime sends the job once that batch commits.
     *
     * Pass a key when the same work may be saved again, such as an order's ID, and it stays one
     * job. Other modules and other jobs of this module can use the same key.
     */
    readonly save: <Payload>(
      job: Job<Payload>,
      payload: Payload,
      key?: string,
    ) => Effect.Effect<Statement, JobError, Invocation>;
  }
>()("runtime/Jobs") {}

export interface JobHandler {
  readonly name: string;
  readonly run: (
    payload: Json,
    delivery: Delivery,
  ) => Effect.Effect<void, Error, InvocationServices>;
}

/** Delivery is at least once, so `run` must be safe to repeat. A failure is retried. */
export function handleJob<Payload>(
  { name, payload }: Job<Payload>,
  run: (
    delivery: Delivery & { readonly payload: Payload },
  ) => Effect.Effect<void, Error, InvocationServices>,
): JobHandler {
  const decode = Schema.decodeUnknownEffect(payload);
  return {
    name,
    run: (value, delivery) =>
      Effect.flatMap(decode(value), (decoded) => run({ ...delivery, payload: decoded })),
  };
}

export interface ScheduledRun extends Delivery {
  readonly scheduledAt: Date;
  /** Staff started this run by hand. */
  readonly manual: boolean;
}

export interface Schedule {
  readonly name: string;
  /** Five fields, read in `timezone`. */
  readonly cron: string;
  /** An IANA name such as "Europe/London", so the job keeps its local time when clocks change. */
  readonly timezone: string;
  readonly run: (run: ScheduledRun) => Effect.Effect<void, Error, InvocationServices>;
}
