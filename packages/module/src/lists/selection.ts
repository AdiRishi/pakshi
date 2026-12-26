import * as Schema from "effect/Schema";

/** Where the things are chosen that an operation can be done to, many at once. */
export interface Many {
  /** The list that has them, such as "records.list". Its module has it in `chooses`. */
  readonly list: string;
  /** The input of the operation that takes the ID of one. Without it, `id`. */
  readonly takes?: string;
  /**
   * The input that takes the version which it had when somebody chose it. The operation then refuses
   * what a colleague has changed since.
   */
  readonly version?: "version" | "revision";
  /**
   * Somebody decides about what they read in the list, as when they approve it. So the version is that
   * of `reads` in the list, and what is different by now stays as it is, also if they chose it by name.
   */
  readonly reads?: boolean;
  /**
   * The operation says itself why it can't be done to one that has left the list, such as a bill that
   * is paid by now. Without it, staff read that it isn't in the list any more.
   */
  readonly saysWhy?: boolean;
  /**
   * One after the other, because the site has a rule that can look at those before. The others are
   * done some at a time.
   */
  readonly inOrder?: boolean;
}

/** The rule that undoes what another request has done already with one of many. */
export const doneOnce = "work.once";

/** Far more than anybody looks through. */
export const mostChosen = 5000;

/**
 * What the list was asked, without `limit`, `cursor` and `total`. It has the versions of what
 * somebody chose, so a few of its rows say it as well.
 */
const list = Schema.JsonObject;

/** What somebody chose in a list: some of it, or everything that it finds but for a few. */
export const Selection = Schema.Union([
  Schema.Struct({
    list,
    ids: Schema.NonEmptyArray(Schema.String),
    /** What the list said when they read it. An operation with `reads` refuses all of them without it. */
    seen: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    list,
    /**
     * What the list said then. What is new since stays out of it. If anything else has come in or
     * gone, nothing is done.
     */
    total: Schema.Int,
    seen: Schema.String,
    except: Schema.Array(Schema.String),
  }),
  /** What an earlier piece of work by the same person has done, to take it back. */
  Schema.Struct({ list, doneBy: Schema.String }),
]);
export type Selection = typeof Selection.Type;

/** Begins or goes on with one piece of work. Each request does a few. */
export const ManyAsked = Schema.Struct({
  /** `crypto.randomUUID()` for each time that somebody begins. The same again goes on with it. */
  id: Schema.String.check(Schema.isUUID()),
  /** Only the first request needs it. `null` afterwards. */
  selection: Schema.NullOr(Selection),
});
export type ManyAsked = typeof ManyAsked.Type;

/** How far a piece of work is. */
export const ManyDone = Schema.Struct({
  done: Schema.Int,
  /** How many are still to come. Whoever asks goes on until there are none. */
  left: Schema.Int,
  /** How many came into the list after somebody had read it. They stay as they are. */
  added: Schema.Int,
  /** Those that stayed as they were, and why. Only the last answer has them. */
  refused: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      /** `null` if nobody knows it any more. */
      name: Schema.NullOr(Schema.String),
      message: Schema.String,
      /** The site's code or Pakshi failed in the middle, so some of it can be done. */
      isHalfway: Schema.Boolean,
    }),
  ),
});
export type ManyDone = typeof ManyDone.Type;
