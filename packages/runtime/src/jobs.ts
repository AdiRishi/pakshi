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

/** Fails a job for good. The queue does not try it again, because every attempt would fail. */
export class JobRefused extends Schema.TaggedError<JobRefused, { readonly brand: unique symbol }>()(
  "JobRefused",
  {
    /** Staff see this. */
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
     * The Runtime sends the job once that batch commits, or in the first minute after `at`.
     * A later job cannot be recalled, so its handler must check that the work is still wanted.
     *
     * Pass a key when the same work may be saved again, such as an order's ID. A new save then
     * replaces the payload and the time of one that has not been sent yet. The queue can still
     * deliver an older one last, so a handler reads the current record and does not rely on the
     * payload. Other modules and other jobs of this module can use the same key.
     */
    readonly save: <Payload>(
      job: Job<Payload>,
      payload: Payload,
      options?: { readonly key?: string | undefined; readonly at?: Date | undefined },
    ) => Effect.Effect<Statement, JobError, Invocation>;
    /**
     * Like `save` with a key, for a schedule that looks for work whose job was lost. It saves
     * nothing while this job still waits to be sent, or while the queue is retrying it.
     */
    readonly saveIfLost: <Payload>(
      job: Job<Payload>,
      payload: Payload,
      key: string,
    ) => Effect.Effect<Statement, JobError, Invocation>;
    /**
     * Runs a job the queue gave up on again, under the same ID. That also works after staff have
     * dismissed it or 30 days have passed. The Runtime keeps no record of a job that succeeded or
     * is on its first attempt, so it would run that one again too. Keep your own status, and let
     * one caller change it from failed before calling this. `false` if a retry is already running.
     */
    readonly retry: <Payload>(
      id: string,
      job: Job<Payload>,
      payload: Payload,
    ) => Effect.Effect<boolean, Error>;
  }
>()("runtime/Jobs") {}

export interface JobHandler {
  readonly name: string;
  readonly run: (
    payload: Json,
    delivery: Delivery,
  ) => Effect.Effect<void, Error, InvocationServices>;
  readonly gaveUp?: (
    payload: Json,
    failure: JobFailure,
  ) => Effect.Effect<void, Error, InvocationServices>;
}

export interface JobFailure {
  readonly id: string;
  /** Why the last attempt failed. */
  readonly error: string;
}

/**
 * Delivery is at least once, so `run` must be safe to repeat. A failure is retried, unless it
 * is `JobRefused`. `gaveUp` runs after the last attempt has failed and may also repeat.
 */
export function handleJob<Payload>(
  { name, payload }: Job<Payload>,
  run: (
    delivery: Delivery & { readonly payload: Payload },
  ) => Effect.Effect<void, Error, InvocationServices>,
  gaveUp?: (
    failure: JobFailure & { readonly payload: Payload },
  ) => Effect.Effect<void, Error, InvocationServices>,
): JobHandler {
  const decode = Schema.decodeUnknownEffect(payload);
  return {
    name,
    run: (value, delivery) =>
      Effect.flatMap(decode(value), (decoded) => run({ ...delivery, payload: decoded })),
    ...(gaveUp && {
      gaveUp: (value, failure) =>
        Effect.flatMap(decode(value), (decoded) => gaveUp({ ...failure, payload: decoded })),
    }),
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
  /**
   * Also runs by the clock in a preview, where schedules otherwise wait for someone to start
   * them. Set it for work that only looks after the module's own data, such as deleting files.
   */
  readonly runInPreviews?: boolean;
  readonly run: (run: ScheduledRun) => Effect.Effect<void, Error, InvocationServices>;
}
