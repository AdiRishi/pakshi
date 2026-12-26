import { StaffMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/*
 * Products and categories are the collections `shop/products` and `shop/categories`, with all the calls
 * `content.*`. The ID of an item in the field `variants` is the ID of the variant. Publishing refuses a
 * variant of another product.
 */

/** The name of the filter of `content.list` that finds products by their stock. */
export const stockFilter = "shop.stock";
/** What it takes. A product fits if one of its sizes does. */
export const ProductsWithStock = Schema.Union([
  Schema.Literals(["sold_out", "uncounted"]),
  /** At most this many are left. */
  Schema.Struct({ atMost: Schema.Int }),
]);

/** What staff do with products beside their texts. */
export const ProductCalls = calls(
  /**
   * Makes a draft of another product with the same texts, pictures and prices. Its variants are new,
   * so they have a stock of their own. `copy` is `crypto.randomUUID()`, and the ID of the new product.
   */
  call("shop.copy_product", {
    input: { product: Schema.String, copy: Schema.NonEmptyString },
    output: Schema.Null,
    staff: { can: "products.edit" },
    thing: "copied_product",
  }),
  /** How many products that are in the shop each of these categories has. */
  call("shop.category_counts", {
    input: { categories: Schema.Array(Schema.String) },
    output: Schema.Array(Schema.Struct({ category: Schema.String, products: Schema.Int })),
    staff: { can: "products.read" },
    reads: true,
  }),
  /** What at most 100 products cost in the shop, or in the draft of one that isn't there. */
  call("shop.price_list", {
    input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
    output: Schema.Array(
      Schema.Struct({
        product: Schema.String,
        /** The lowest and the highest price of its sizes. */
        from: Schema.NullOr(StaffMoney),
        to: Schema.NullOr(StaffMoney),
        variants: Schema.Array(
          Schema.Struct({
            variant: Schema.String,
            name: Schema.String,
            price: Schema.NullOr(StaffMoney),
          }),
        ),
      }),
    ),
    staff: { can: "products.read" },
    reads: true,
  }),
);
