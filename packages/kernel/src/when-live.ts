import type { SiteDefinition } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { decodeInput, job } from "@repo/module/contract";
import { payloadVersion } from "@repo/module/host";
import { Call, Jobs, type Module } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const liveJob = job("release.live", { module: Schema.String });
const decodeJob = decodeInput(liveJob.payloadSchema);

/** Runs `goesLive` of all modules with the switch, and `whenLive` of each in a job of its own. */
export function whenLiveOf<Services>(modules: readonly Module<Services>[]) {
  const interested = modules.filter(({ whenLive }) => whenLive);
  return {
    job: liveJob._tag,
    payloadVersion: payloadVersion(liveJob.payloadSchema),
    /** For the batch that makes a release live, in the place of `before`. */
    save: Effect.fnUntraced(function* (before: SiteDefinition | undefined) {
      const jobs = yield* Jobs;
      const saved = yield* Effect.forEach(interested, ({ id }) =>
        jobs.save(liveJob, { module: id }, { key: id }),
      );
      const { definition } = (yield* Call).release;
      const together = yield* Effect.forEach(
        modules,
        ({ goesLive }) => goesLive?.(definition, before) ?? Effect.succeed([]),
      );
      return [...saved, ...together.flat()];
    }),
    /** Works for the release that is live now, which can be a later one. */
    run: Effect.fnUntraced(function* (payload: Json) {
      const { module } = yield* decodeJob(payload);
      const { definition } = (yield* Call).release;
      yield* interested.find(({ id }) => id === module)?.whenLive?.(definition) ?? Effect.void;
    }),
  };
}
