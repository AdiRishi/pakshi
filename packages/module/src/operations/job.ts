import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Call } from "../calls/call.ts";
import type { Failure } from "../calls/failure.ts";
import type { JobWith } from "../jobs/jobs.ts";
import { payloadVersion } from "../jobs/version.ts";
import { runnable } from "./run.ts";

/** Work that a module does later, for `Jobs.save`. The name begins with the module's. */
export const job = <const Payload extends Schema.Struct.Fields>(
  name: `${string}.${string}`,
  payload: Payload,
) => ({ _tag: name, payloadSchema: Schema.Struct(payload) });

/** Says what does the work of a job, for `jobs` of `defineModule`. */
export const doing = <Payload, Services>(
  { _tag, payloadSchema }: JobWith<Payload>,
  handler: (payload: Payload) => Effect.Effect<void, Failure, Services | Call>,
) => ({
  ...runnable(_tag, { input: payloadSchema, output: Schema.Void }, handler),
  payloadVersion: payloadVersion(payloadSchema),
});
