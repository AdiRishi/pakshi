import { Cloudflare, Progress } from "@repo/deploy/shared";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const Wanted = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("online"),
    /** From `offerBuild`. An earlier one is a rollback. */
    build: Schema.String,
    /** A version from `publishRuntime`. */
    runtime: Schema.String,
    /**
     * The project's own domain, once visitors reach the site there. Links in emails and the way back
     * from a payment then use it. `null` for the address that every project has.
     */
    domain: Schema.NullOr(Schema.String),
  }),
  /** Visitors get nothing. The data, the secrets and Studio stay. */
  Schema.Struct({ state: Schema.Literal("offline") }),
  /** Nothing of the project stays. */
  Schema.Struct({ state: Schema.Literal("deleted") }),
]);
export type Wanted = typeof Wanted.Type;
export type WantedOnline = Extract<Wanted, { state: "online" }>;
const isSame = Schema.toEquivalence(Wanted);

/** This run stops, and nothing is wrong. A later one goes on from what is there then. */
export class Later extends Data.TaggedError("Later")<{ readonly reason: string }> {}
/** While this run worked, somebody has asked for something else. */
export class WantsOther extends Data.TaggedError("WantsOther") {}

/** Below this a run stops, because other projects need the same requests. */
const enoughRequests = 100;

/** Before each step it asks whether the step is still wanted, and whether Cloudflare has room. */
export const stepsFor =
  (want: Wanted, askWanted: Effect.Effect<Wanted | null>) =>
  <A, E, R>(words: string, work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const now = yield* askWanted;
      if (now === null || !isSame(now, want)) return yield* new WantsOther();
      const { requestsLeft } = yield* Cloudflare;
      if ((yield* requestsLeft) < enoughRequests)
        return yield* new Later({ reason: "Cloudflare takes no more requests for some minutes." });
      yield* (yield* Progress)(words);
      return yield* work;
    });
export type Step = ReturnType<typeof stepsFor>;
