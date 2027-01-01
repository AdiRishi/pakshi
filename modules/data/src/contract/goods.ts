import { WireMoney } from "@repo/definition/schema";
import { contract, hook } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Row } from "./row.ts";

const Amount = Schema.NullOr(WireMoney);
export const ImportedPrice = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  price: Amount,
  recommended: Amount,
});

/** What the shop says about its entries. No other module hears of it. */
export const goods = contract("goods", {
  operations: {},
  hooks: {
    describes: hook({
      says: "Something that the site reads points at these products or categories. Give them as the reads of the shop do, in the same order and without those that nobody can buy, or `null` for a collection that you don't describe.",
      input: {
        collection: Schema.String,
        rows: Schema.Array(Row),
        /** `null` on a site with one language. */
        language: Schema.NullOr(Schema.String),
      },
      output: Schema.NullOr(Schema.Array(Row)),
    }),
    priced: hook({
      says: "The file of an import says what these variants cost. It is told in the transaction that saves the products.",
      input: { prices: Schema.Array(ImportedPrice) },
      output: Schema.Void,
    }),
    copied: hook({
      says: "Staff duplicated an entry. Copy what belongs to it beside its fields, such as the prices of a product. `items` has the ID of each item of its lists, and the one that the same item has in the copy. It is told in the transaction that saves the draft.",
      input: {
        collection: Schema.String,
        id: Schema.String,
        copy: Schema.String,
        items: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
      },
      output: Schema.Void,
    }),
  },
});
