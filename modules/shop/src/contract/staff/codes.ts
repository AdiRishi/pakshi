import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Cursor, Time } from "./shared.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

const Code = Schema.Struct({
  /** In capitals. People type it in any way. */
  code: Schema.NonEmptyString.check(Schema.isMaxLength(50)),
  takes: Schema.Union([
    Schema.Struct({ percent: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })) }),
    Schema.Struct({ amount: WireMoney }),
  ]),
  /** What the things have to cost before the code. */
  least: Schema.NullOr(WireMoney),
  from: Schema.NullOr(Time),
  until: Schema.NullOr(Time),
  /** How many orders can use it. */
  most: Schema.NullOr(Count),
});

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
