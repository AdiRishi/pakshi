import { StaffMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { priceChanges, products } from "../pricing.ts";
import { stockBatch } from "../stock.ts";

/** What things cost. A price isn't a part of the draft of a product: buyers see a new one at once. */
export const PriceCalls = calls(
  /**
   * The prices of all variants of these products for which somebody has written one, in the usual
   * market or in another one.
   */
  call("shop.prices", {
    input: { products, market: Schema.optionalKey(Schema.String) },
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
   * one since `from`. Something that is in the shop always has a price in the usual market.
   */
  call("shop.set_prices", {
    input: {
      market: Schema.optionalKey(Schema.String),
      /** When staff count the same products, save both or neither. */
      stock: Schema.optionalKey(Schema.Struct(stockBatch(1000))),
      changes: priceChanges,
    },
    output: Schema.Null,
    staff: { can: "prices.edit" },
    thing: "price",
  }),
);
