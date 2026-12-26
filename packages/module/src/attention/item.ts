import * as Schema from "effect/Schema";

/** Something that a member of staff should know about when they open Studio. */
export const AttentionItem = Schema.Struct({
  /**
   * `waiting` for this person to do it, a `problem` that something went wrong with, what this person
   * `asked` a colleague for, what comes `next`, or what was changed `lately`.
   */
  section: Schema.Literals(["waiting", "problem", "asked", "next", "lately"]),
  /** Such as "Enquiries" or the title of an entry. */
  title: Schema.String,
  /** A sentence, such as "Goes live in en and fr." It is empty if the title says everything. */
  detail: Schema.String,
  /** How many there are, for something that waits. */
  count: Schema.NullOr(Schema.Int),
  /** Milliseconds since 1970: when it happened, or when it will. */
  at: Schema.NullOr(Schema.Int),
  /** The colleague who did it. */
  by: Schema.NullOr(Schema.String),
  /** Where Studio goes from here. Each module adds the places that are its own. */
  opens: Schema.NullOr(
    Schema.Union([
      Schema.Struct({
        place: Schema.Literal("collection"),
        collection: Schema.String,
        /** As in `records.list` and `content.list`. */
        show: Schema.String,
        where: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
      }),
      Schema.Struct({
        place: Schema.Literal("entry"),
        collection: Schema.String,
        id: Schema.String,
      }),
      Schema.Struct({ place: Schema.Literal("payment"), id: Schema.String }),
      Schema.Struct({ place: Schema.Literal("subscription"), id: Schema.String }),
      /** The orders of the shop that wait to be sent. */
      Schema.Struct({ place: Schema.Literal("orders") }),
      /** What nobody can buy, because staff haven't counted it yet. */
      Schema.Struct({ place: Schema.Literal("stock") }),
      /** What the shop asks for the delivery. */
      Schema.Struct({ place: Schema.Literal("deliveries") }),
      /** All payments, for a problem that isn't about one of them. */
      Schema.Struct({ place: Schema.Literal("payments") }),
    ]),
  ),
  /** Only for work that Pakshi has given up. */
  failedJobs: Schema.optionalKey(
    Schema.Struct({
      /** For `jobs.run_again` and `jobs.dismiss`. */
      ids: Schema.NonEmptyArray(Schema.String),
      /**
       * Not for a secret email, because Pakshi doesn't keep it, and not for a workflow that was
       * refused what the person who started it may not do.
       */
      canRunAgain: Schema.Boolean,
    }),
  ),
});
export type AttentionItem = typeof AttentionItem.Type;
