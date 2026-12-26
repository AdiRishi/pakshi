import { contract, operation } from "@repo/module/contract";
import { Place } from "@repo/module/host";
import * as Schema from "effect/Schema";

/** One letter is in nearly everything. */
const Words = Schema.String.check(Schema.isPattern(/\S.*\S/su));

/** One question to everything that the site keeps. */
export const find = contract("find", {
  operations: {
    everything: operation({
      says: "Finds people, orders, payments, entries and records by a few words, in all parts of the site that this person may see. A few of each part.",
      input: { words: Words },
      output: Schema.Array(
        Schema.Struct({
          /** What the part is called, such as "People". */
          label: Schema.String,
          /** This part didn't answer. The others did. */
          hasFailed: Schema.Boolean,
          items: Schema.Array(
            Schema.Struct({
              title: Schema.String,
              /** What tells it from others of the same name. */
              hint: Schema.NullOr(Schema.String),
              /** The day that does the same, in milliseconds since 1970. */
              at: Schema.NullOr(Schema.Int),
              opens: Place,
            }),
          ),
        }),
      ),
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
  },
});
