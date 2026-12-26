import { StaffMoney, WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { stockBatch } from "../stock.ts";

const products = Schema.Array(Schema.String).check(Schema.isMaxLength(100));
const Changed = Schema.Struct({
  /** What stood there when somebody began to write. */
  from: Schema.NullOr(WireMoney),
  to: Schema.NullOr(WireMoney),
});

/** What things cost. A price isn't a part of the draft of a product: buyers see a new one at once. */
export const PriceCalls = calls(
  /** The prices of all variants of these products for which somebody has written one. */
  call("shop.prices", {
    input: { products },
    output: Schema.Array(
      Schema.Struct({
        product: Schema.String,
        variant: Schema.String,
        /** Whether buyers can see it now. */
        isOnSale: Schema.Boolean,
        price: Schema.NullOr(StaffMoney),
        /** What its maker prints on it or suggests. */
        recommended: Schema.NullOr(StaffMoney),
      }),
    ),
    staff: { can: "products.read" },
    reads: true,
  }),
  /**
   * Changes some prices, all or none. It is refused with `condition` if a colleague has written another
   * one since `from`. Something that is in the shop always has a price.
   */
  call("shop.set_prices", {
    input: {
      /** When staff count the same products, save both or neither. */
      stock: Schema.optionalKey(Schema.Struct(stockBatch(1000))),
      changes: Schema.Array(
        Schema.Struct({
          product: Schema.String,
          variant: Schema.String,
          price: Schema.optionalKey(Changed),
          recommended: Schema.optionalKey(Changed),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
    },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "price",
  }),
);
