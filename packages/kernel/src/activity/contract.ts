import { contract, listing, operation, pageOf } from "@repo/module/contract";
import { LoggedValue } from "@repo/module/host";
import * as Schema from "effect/Schema";

/** Milliseconds since 1970. */
const Time = Schema.Int;
const Text = Schema.NullOr(Schema.String);

/** Who did what. Nobody can change it, and it goes a year back. */
export const activity = contract("activity", {
  operations: {
    list: operation({
      says: "What staff changed, sent and downloaded, the newest first.",
      input: {
        /** `search` finds words in the name of a thing or of a person. */
        ...listing,
        /** Of one member of staff. */
        staff: Schema.optionalKey(Schema.String),
        /** Such as ["order", "payment"]. */
        kinds: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
        /** One line, by its `id`. */
        line: Schema.optionalKey(Schema.String),
        /** What happened to one thing. */
        thing: Schema.optionalKey(
          Schema.Struct({ kind: Schema.String, collection: Text, id: Schema.String }),
        ),
        /** Each thing of what somebody did to many at once: `together.id` of its line. */
        together: Schema.optionalKey(Schema.String),
        from: Schema.optionalKey(Time),
        until: Schema.optionalKey(Time),
      },
      output: Schema.Struct({
        ...pageOf(
          Schema.Struct({
            id: Schema.String,
            at: Time,
            /** Under the name that they had then. `null` for the command line. */
            by: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
            /**
             * Such as "Sent order #1042", to stand after the name of whoever did it. If the code of a
             * button did it, that is in it.
             */
            says: Schema.String,
            /** Such as "shop.mark_sent". */
            operation: Schema.String,
            thing: Schema.NullOr(
              Schema.Struct({
                /** Such as "order", or "entry" with a `collection`. It says which page opens. */
                kind: Schema.String,
                collection: Text,
                /** `null` if it was several, or if this person may not see it. */
                id: Text,
                /** What it was called then. `null` if they may not see it, or if it was forgotten. */
                name: Text,
                /** It was deleted for good, by this line or later, so no page opens. */
                isGone: Schema.Boolean,
              }),
            ),
            /** This person may not see what it is about. `says` tells them that, and `changes` is empty. */
            isHidden: Schema.Boolean,
            /** It stopped halfway. What it had saved by then is still there. */
            hasFailed: Schema.Boolean,
            /** It was done to so many at once, and this line is about one of them. */
            together: Schema.NullOr(Schema.Struct({ id: Schema.String, count: Schema.Int })),
            /** Empty if this person may not see the thing. After an erase only the labels are left. */
            changes: Schema.Array(
              Schema.Struct({
                label: Schema.String,
                /** The label is then only its collection, as in what somebody may open. */
                entry: Schema.NullOr(
                  Schema.Struct({ collection: Schema.String, id: Schema.String }),
                ),
                before: LoggedValue,
                after: LoggedValue,
                /** Both are `null` because somebody erased them, and not because they were empty. */
                isForgotten: Schema.Boolean,
              }),
            ),
          }),
        ),
      }),
      who: { staff: { can: "activity.read" } },
      reads: true,
    }),
    people: operation({
      says: "Everybody on the staff who is in the log, also who has left, under their last name there.",
      input: {},
      output: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      who: { staff: { can: "activity.read" } },
      reads: true,
    }),
  },
});
