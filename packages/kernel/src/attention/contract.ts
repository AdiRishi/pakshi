import { call, calls } from "@repo/module/contract";
import { AttentionItem } from "@repo/module/host";
import * as Schema from "effect/Schema";

export const AttentionCalls = calls(
  /** For Studio's first page. Each person gets what belongs to their areas. */
  call("attention.list", {
    input: {},
    output: Schema.Array(AttentionItem),
    staff: { area: "own" },
  }),
  /**
   * Tries work again that Pakshi has given up, such as an email or a job of the site. Whoever sees
   * the problem in `attention.list` can do it.
   */
  call("jobs.run_again", {
    input: { ids: Schema.NonEmptyArray(Schema.String) },
    output: Schema.Void,
    staff: { area: "own" },
  }),
  /** Takes it off the list, and it is never done. */
  call("jobs.dismiss", {
    input: { ids: Schema.NonEmptyArray(Schema.String) },
    output: Schema.Void,
    staff: { area: "own" },
  }),
);
