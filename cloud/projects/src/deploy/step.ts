import { Progress } from "@repo/deploy/shared";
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
     * One of the project's own domains, once visitors reach the site there. Links in emails and the
     * way back from a payment then use it. `null` for the address that every project has.
     */
    domain: Schema.NullOr(Schema.String),
  }),
  /**
   * Storage and a Runtime without visitors, staff or work of its own, for a project that gets the data
   * of a backup. `online` with the same build comes after it.
   */
  Schema.Struct({
    state: Schema.Literal("restoring"),
    build: Schema.String,
    runtime: Schema.String,
    /** The ID of the backup. A database that has other data is refused. */
    backup: Schema.String,
  }),
  /** Visitors get nothing. The data, the secrets and Studio stay. */
  Schema.Struct({ state: Schema.Literal("offline") }),
  /** Nothing of the project stays. */
  Schema.Struct({ state: Schema.Literal("deleted") }),
]);
export type Wanted = typeof Wanted.Type;
export type WantedOnline = Extract<Wanted, { state: "online" }>;
export type WantedRestoring = Extract<Wanted, { state: "restoring" }>;
const isSame = Schema.toEquivalence(Wanted);

/** While this run worked, somebody has asked for something else. */
export class WantsOther extends Schema.TaggedError<WantsOther, { readonly brand: unique symbol }>(
  "@repo/cloud-projects/WantsOther",
)("WantsOther", {}) {}

/** Before each step it asks whether the step is still wanted. */
export const stepsFor =
  (want: Wanted, askWanted: Effect.Effect<Wanted | null>) =>
  <A, E, R>(words: string, work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const now = yield* askWanted;
      if (now === null || !isSame(now, want)) return yield* new WantsOther();
      yield* (yield* Progress)(words);
      return yield* work;
    });
export type Step = ReturnType<typeof stepsFor>;
