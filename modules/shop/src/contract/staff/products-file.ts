import { WireMoney } from "@repo/definition/schema";
import { call, calls } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const textInFile = Schema.optionalKey(Schema.NullOr(Schema.String));
/**
 * What a file says about a product. Without a key it doesn't say it, so that stays as it is, and `null` or
 * an empty list clears it. Sizes that aren't in the file stay too.
 */
const ProductInFile = Schema.Struct({
  title: Schema.String,
  slug: Schema.NullOr(Schema.String),
  /** Formatted text, as in `content.save_draft`. */
  description: Schema.optionalKey(Schema.Json),
  /** Each as the names from the top. One that isn't there is made, as a draft. */
  categories: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
  tags: textInFile,
  /** The ID of a file that was uploaded for it, or an address or a name as it stands in the file. */
  pictures: Schema.optionalKey(
    Schema.Array(Schema.Union([Schema.String, Schema.Struct({ id: Schema.String })])),
  ),
  variants: Schema.Array(
    Schema.Struct({
      /** The number of its row, for what is wrong with it. */
      line: Schema.Int,
      options: Schema.optionalKey(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      ),
      price: Schema.optionalKey(Schema.NullOr(WireMoney)),
      recommended: Schema.optionalKey(Schema.NullOr(WireMoney)),
      /** `null` for something that never runs out. */
      stock: Schema.optionalKey(Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)))),
      sku: textInFile,
      barcode: textInFile,
      grams: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      hsCode: textInFile,
      taxClass: textInFile,
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(1000)),
});
const fromFile = {
  /** Publish only drafts saved by the import, including an earlier run of the same file. */
  publish: Schema.optionalKey(Schema.Boolean),
  /** The database does one thing at a time, so a longer file comes in pieces. */
  products: Schema.Array(ProductInFile).check(Schema.isMaxLength(25)),
};
const FromFile = Schema.Struct({
  /** One for each product, in the same order. */
  products: Schema.Array(
    Schema.Struct({
      /** `null` for one that is refused. */
      id: Schema.NullOr(Schema.String),
      /** One that is refused stays as it was. */
      did: Schema.Literals(["new", "changed", "same", "refused"]),
      /** Whether this import published it. */
      published: Schema.Boolean,
      /** Why it is refused, in the language of the reader. */
      problems: Schema.Array(
        Schema.Struct({ line: Schema.NullOr(Schema.Int), text: Schema.String }),
      ),
      /** How many of its sizes get another stock. */
      stock: Schema.Int,
      /** The pictures that the shop doesn't have. Upload them, and name their IDs in the import. */
      pictures: Schema.Array(Schema.String),
    }),
  ),
  /** The categories that weren't there. */
  categories: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

/** Many products at once, from a file that `readProductsFile` has read. `pakshi import` asks these too. */
export const ProductsFileCalls = calls(
  /**
   * Says what `shop.import_products` would do, and changes nothing. A product is found by the SKU of one
   * of its sizes, or else by its address, or by its name if the file has no address.
   */
  call("shop.check_import", {
    input: fromFile,
    output: FromFile,
    staff: { can: "products.edit" },
    reads: true,
  }),
  /**
   * Writes products of a file. Texts wait in a draft unless `publish` is set. Prices and stock count at once.
   * The same again changes nothing.
   */
  call("shop.import_products", {
    input: fromFile,
    output: FromFile,
    staff: { can: "products.edit" },
  }),
);
