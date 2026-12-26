import { call, calls } from "@repo/module/contract";
import { AttentionItem, WaitingItem } from "@repo/module/host";
import * as Schema from "effect/Schema";

export const AttentionCalls = calls(
  /** For Studio's first page. Each person gets what they can do something about. */
  call("attention.list", {
    input: {},
    output: Schema.Array(AttentionItem),
    staff: { can: "any staff" },
    reads: true,
  }),
  /**
   * How much waits in each place that this person can do something about. For the numbers in Studio's
   * menu, and cheap enough to ask every minute.
   */
  call("attention.waiting", {
    input: {},
    output: Schema.Array(WaitingItem),
    staff: { can: "any staff" },
    reads: true,
  }),
  /**
   * Tries work again that Pakshi has given up, such as an email or a job of the site. Whoever sees
   * the problem in `attention.list` can do it.
   */
  call("jobs.run_again", {
    input: { ids: Schema.NonEmptyArray(Schema.String) },
    output: Schema.Void,
    staff: { can: "any staff" },
    thing: "job",
  }),
  /** Takes it off the list, and it is never done. */
  call("jobs.dismiss", {
    input: { ids: Schema.NonEmptyArray(Schema.String) },
    output: Schema.Void,
    staff: { can: "any staff" },
    thing: "job",
  }),
);
