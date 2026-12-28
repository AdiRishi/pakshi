import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Code } from "../pricing.ts";
import { Cursor } from "./shared.ts";

/** Discount codes. */
export const CodeCalls = calls(
  /** The newest first. `search` is the start of a code. Empty for all. */
  call("shop.codes", {
    input: { search: Schema.String, cursor: Cursor },
    output: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          ...Code.fields,
          /** How many orders have it. With a limit, whoever is paying with it now counts too. */
          used: Schema.Int,
          standing: Schema.Literals(["works", "not_yet", "over", "used_up"]),
        }),
      ),
      nextCursor: Cursor,
    }),
    staff: { can: "prices.edit" },
    reads: true,
  }),
  call("shop.save_code", {
    input: {
      ...Code.fields,
      /**
       * A new one is refused with `duplicate` if the code is there already, and another one with
       * `not_found` if it isn't there any more.
       */
      isNew: Schema.Boolean,
    },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "code",
  }),
  call("shop.delete_code", {
    input: { code: Schema.String },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "code",
  }),
);
