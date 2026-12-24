import { Schema } from "effect";

import { Category, Discount, Price, Product, ShippingRule, TaxRule, Variant } from "./catalogue.ts";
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
export const SaveVariantResult = Schema.Union([
  ...SaveResult.members,
  /** Another variant has this stock code. */
  Schema.Struct({ status: Schema.Literal("duplicate") }),
]);
export type SaveVariantResult = typeof SaveVariantResult.Type;

/** Each list of products, variants and categories is in the order staff gave it. */
export const Overview = Schema.Struct({
  categories: Schema.Array(Category),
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
