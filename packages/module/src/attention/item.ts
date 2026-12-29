import * as Schema from "effect/Schema";

import { Place } from "./place.ts";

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
  /** The total for failed jobs. For waiting items, 100 stands for 100 or more. */
  count: Schema.NullOr(Schema.Int),
  /** Milliseconds since 1970: when it happened, or when it will. */
  at: Schema.NullOr(Schema.Int),
  /** The colleague who did it. */
  by: Schema.NullOr(Schema.String),
  /** `null` if there is nothing to open. */
  opens: Schema.NullOr(Place),
  /** Only for work that Pakshi has given up. */
  failedJobs: Schema.optionalKey(
    Schema.Struct({
      /** The current batch of failure IDs. Pass these unchanged to `jobs.run_again` or `jobs.dismiss`. */
      ids: Schema.NonEmptyArray(Schema.String),
      /**
       * Not for a secret email, because Pakshi doesn't keep it, and not for a workflow that was
       * refused what the person who started it may not do.
       */
      canRunAgain: Schema.Boolean,
      /** Finds the reason in the log, for whoever built the site. Of the last one, if there are several. */
      request: Schema.NullOr(Schema.String),
    }),
  ),
});
export type AttentionItem = typeof AttentionItem.Type;

/** What waits in one place, with how much of it. */
export const WaitingItem = Schema.Struct({
  title: Schema.String,
  detail: Schema.String,
  /** At least 1. 100 stands for 100 or more, because nobody counts further at a glance. */
  count: Schema.Int,
  /** When the first and the last of them came, in milliseconds since 1970. `null` if that says nothing. */
  oldest: Schema.NullOr(Schema.Int),
  newest: Schema.NullOr(Schema.Int),
  opens: Place,
});
export type WaitingItem = typeof WaitingItem.Type;
