import { SaidSchema } from "@repo/definition/schema";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import { type Failure, unexpected } from "../calls/failure.ts";
import { decodeInput } from "../calls/input.ts";
import type { JobWith } from "../jobs/jobs.ts";
import { payloadVersion } from "../jobs/version.ts";
import type { Runnable } from "./run.ts";

/** Work that a module does later, for `Jobs.save`. The name begins with the module's. */
export const job = <const Payload extends Schema.Struct.Fields>(
  name: `${string}.${string}`,
  payload: Payload,
) => ({ _tag: name, payloadSchema: Schema.Struct(payload) });

/** A job can try again, optionally after a provider deadline in milliseconds since 1970. */
export class RetryJob extends Schema.TaggedError<RetryJob, { readonly brand: unique symbol }>(
  "@repo/module/RetryJob",
)("RetryJob", {
  message: Schema.String,
  says: Schema.optional(SaidSchema),
  againAt: Schema.optional(Schema.Finite),
}) {}

export interface Work<Services, E = never> extends Runnable<Services, E> {
  readonly payloadVersion: string;
}

/** Says what does the work of a job, for `jobs` of `defineModule`. */
export function doing<Payload, Services>(
  job: JobWith<Payload>,
  handler: (payload: Payload) => Effect.Effect<void, Failure, Services | Call>,
): Work<Services>;
export function doing<Payload, Services>(
  job: JobWith<Payload>,
  handler: (payload: Payload) => Effect.Effect<void, Failure | RetryJob, Services | Call>,
): Work<Services, RetryJob>;
export function doing<Payload, Services>(
  { _tag, payloadSchema }: JobWith<Payload>,
  handler: (payload: Payload) => Effect.Effect<void, Failure | RetryJob, Services | Call>,
): Work<Services, RetryJob> {
  const decode = decodeInput(Schema.toCodecJson(payloadSchema));
  return {
    name: _tag,
    payloadVersion: payloadVersion(payloadSchema),
    run: (input) =>
      decode(input).pipe(Effect.flatMap(handler), Effect.catchTags(unexpected), Effect.as(null)),
  };
}
