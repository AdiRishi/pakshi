import type { Json } from "@repo/definition";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Call } from "./calls/call.ts";
import { call } from "./calls/contract.ts";
import { decodeInput } from "./calls/dispatch.ts";
import { Jobs } from "./jobs/jobs.ts";
import type { Module } from "./module.ts";

const job = call("release.live", { input: { module: Schema.String }, output: Schema.Void });
const decodeJob = decodeInput(job.payloadSchema);

/** Runs `whenLive` of the modules that have one, each in a job of its own. */
export function whenLiveOf<Services>(modules: readonly Module<Services>[]) {
  const interested = modules.filter(({ whenLive }) => whenLive);
  return {
    job: job._tag,
    /** For the batch that makes a release live. */
    save: Effect.gen(function* () {
      const jobs = yield* Jobs;
      return yield* Effect.forEach(interested, ({ id }) => jobs.save(job, { module: id }));
    }),
    /** Works for the release that is live now, which can be a later one. */
    run: Effect.fnUntraced(function* (payload: Json) {
      const { module } = yield* decodeJob(payload);
      const { definition } = (yield* Call).release;
      yield* interested.find(({ id }) => id === module)?.whenLive?.(definition) ?? Effect.void;
    }),
  };
}
