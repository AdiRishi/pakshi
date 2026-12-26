import { contract, hook } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Row } from "./row.ts";

/** What the shop says about its entries. No other module hears of it. */
export const goods = contract("goods", {
  operations: {},
  hooks: {
    describes: hook({
      says: "Something that the site reads points at these products or categories. Give them as the reads of the shop do, one for each row and in the same order, or `null` for a collection that you don't describe.",
      input: {
        collection: Schema.String,
        rows: Schema.Array(Row),
        /** `null` on a site with one language. */
        language: Schema.NullOr(Schema.String),
      },
      output: Schema.NullOr(Schema.Array(Row)),
    }),
  },
});
