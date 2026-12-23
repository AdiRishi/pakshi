import { Schema } from "effect";

import { Discount, Price, Product, ShippingRule, TaxRule, Variant } from "./catalogue.ts";
import { revision } from "./common.ts";
import { GiftCard, Stock } from "./inventory.ts";

export * from "./catalogue.ts";
export * from "./carts.ts";
export * from "./inventory.ts";

export const SaveResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), revision }),
  Schema.Struct({ status: Schema.Literals(["invalid", "conflict"]) }),
]);
export type SaveResult = typeof SaveResult.Type;

export const Overview = Schema.Struct({
  products: Schema.Array(Product),
  variants: Schema.Array(Variant),
  prices: Schema.Array(Price),
  taxes: Schema.Array(TaxRule),
  shipping: Schema.Array(ShippingRule),
  discounts: Schema.Array(Discount),
  stock: Schema.Array(Stock),
  giftCards: Schema.Array(GiftCard),
});
export type Overview = typeof Overview.Type;
