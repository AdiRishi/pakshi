import { contract, operation } from "@repo/module/contract";
import { AttentionItem, WaitingItem } from "@repo/module/host";
import * as Schema from "effect/Schema";

const who = { staff: { can: "any staff" } } as const;

const FailurePosition = Schema.Struct({ rank: Schema.Int, at: Schema.Int, id: Schema.String });
export type FailurePosition = typeof FailurePosition.Type;

/** What staff should look at, for the first page of Studio and for its menu. */
export const attention = contract("attention", {
  operations: {
    list: operation({
      says: "What this person can do something about.",
      input: {
        /** Pass nextFailures to read only the next page of failed work. */
        after: Schema.optionalKey(FailurePosition),
      },
      output: Schema.Array(
        Schema.Struct({
          ...AttentionItem.fields,
          nextFailures: Schema.optionalKey(FailurePosition),
        }),
      ),
      who,
      reads: true,
    }),
    /** Cheap enough to ask every minute. */
    waiting: operation({
      says: "How much waits in each place that this person can do something about.",
      input: {},
      output: Schema.Array(WaitingItem),
      who,
      reads: true,
    }),
  },
});

export const batchSize = 50;
export const failureIds = Schema.NonEmptyArray(Schema.String).check(Schema.isMaxLength(batchSize));
const input = { ids: failureIds };

/** Work that Pakshi has given up. Whoever sees the problem in `attention.list` can do these. */
export const jobs = contract("jobs", {
  operations: {
    run_again: operation({
      says: "Tries work again that Pakshi has given up, such as an email or a job of the site.",
      input,
      output: Schema.Void,
      who,
      thing: "job",
    }),
    dismiss: operation({
      says: "Takes it off the list, and it is never done.",
      input,
      output: Schema.Void,
      who,
      thing: "job",
    }),
  },
});
