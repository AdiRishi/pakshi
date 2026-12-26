import type { Json } from "@repo/definition/wire";
import { call, decodeInput } from "@repo/module/contract";
import { Call, Jobs, type Module } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const job = call("release.live", { input: { module: Schema.String }, output: Schema.Void });
const decodeJob = decodeInput(job.payloadSchema);

/** Runs `goesLive` of all modules with the switch, and `whenLive` of each in a job of its own. */
export function whenLiveOf<Services>(modules: readonly Module<Services>[]) {
  const interested = modules.filter(({ whenLive }) => whenLive);
  return {
    job: job._tag,
    /**
     * For the batch that makes a release live. It runs again after a minute, because Cloudflare's
     * queue still runs the Runtime before this one for some seconds after a deployment.
     */
    save: Effect.gen(function* () {
      const jobs = yield* Jobs;
      const again = new Date((yield* Clock.currentTimeMillis) + 60_000);
      const saved = yield* Effect.forEach(interested, ({ id }) =>
        Effect.all([
          jobs.save(job, { module: id }),
          jobs.save(job, { module: id }, { key: id, at: again }),
        ]),
      );
      const { definition } = (yield* Call).release;
      const together = yield* Effect.forEach(
        modules,
        ({ goesLive }) => goesLive?.(definition) ?? Effect.succeed([]),
      );
      return [...saved.flat(), ...together.flat()];
    }),
    /** Works for the release that is live now, which can be a later one. */
    run: Effect.fnUntraced(function* (payload: Json) {
      const { module } = yield* decodeJob(payload);
      const { definition } = (yield* Call).release;
      yield* interested.find(({ id }) => id === module)?.whenLive?.(definition) ?? Effect.void;
    }),
  };
}
