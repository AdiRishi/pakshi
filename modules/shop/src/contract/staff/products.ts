import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/*
 * Products and categories are the collections `shop/products` and `shop/categories`, with all the calls
 * `content.*`. The ID of an item in the field `variants` is the ID of the variant. Publishing refuses a
 * variant of another product.
 */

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
);
