import { placeNames } from "@repo/definition/hosting";
import { report } from "@repo/deploy/shared";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The highest release that the project's record knows. A run hears of each one with `NoteRelease`. */
const known = Schema.Int;
/** When the project's data goes, in milliseconds. */
const goesAt = Schema.Finite;

/** Where most visitors are. The project's database is made near them once, and stays there. */
const visitors = Schema.NullOr(Schema.Literals(placeNames));

export const Wanted = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("online"),
    /** From `offerBuild`. An earlier one is a rollback. */
    build: Schema.String,
    /** A version of the Runtime stored by the engine. */
    runtime: Schema.String,
    /**
     * One of the project's own domains, once visitors reach the site there. Links in emails and the
     * way back from a payment then use it. `null` for the address that every project has.
     */
    domain: Schema.NullOr(Schema.String),
    /** The backup cleared for this first release by the restore command. */
    restoredBackup: Schema.optionalKey(Schema.String),
    visitors,
    known,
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
    visitors,
    known,
  }),
  /**
   * Visitors get nothing. The data, the secrets and Studio stay, for good or until `goesAt`.
   */
  Schema.Struct({ state: Schema.Literal("offline"), known, goesAt: Schema.NullOr(goesAt) }),
  /** Nothing of the project stays. It was `offline` with the same `goesAt` before. */
  Schema.Struct({ state: Schema.Literal("deleted"), known, goesAt }),
]);
export type Wanted = typeof Wanted.Type;
type WithoutKnown<W> = W extends unknown ? Omit<W, "known"> : never;
/** What somebody wants. The rest is what the project's record knows. */
export type Wish = WithoutKnown<Wanted>;
export type WantedOnline = Extract<Wanted, { state: "online" }>;
export type WantedRestoring = Extract<Wanted, { state: "restoring" }>;
export type WantedOffline = Extract<Wanted, { state: "offline" }>;
const equal = Schema.toEquivalence(Wanted);
/** A run itself makes the record know a new release. */
const isSame = (one: Wanted, other: Wanted) => equal({ ...one, known: 0 }, { ...other, known: 0 });

/**
 * Hears the number of a release before visitors get it, and has to write it into the project's
 * record. So a record that knows less than Cloudflare is an old one, and not one of a run that died.
 */
export const NoteRelease = Context.Reference<(release: number) => Effect.Effect<void>>(
  "@repo/cloud-projects/NoteRelease",
  { defaultValue: () => () => Effect.void },
);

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
      yield* report(words);
      return yield* work;
    });
export type Step = ReturnType<typeof stepsFor>;
