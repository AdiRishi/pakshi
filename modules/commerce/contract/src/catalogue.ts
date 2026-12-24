import { MediaId, MediaView } from "@repo/media-contract";
import { taxClass, TaxMode, TaxRates } from "@repo/quotes";
import { Schema } from "effect";

import { country, edit, market, name, positive, revision } from "./common.ts";

const category = { id: name, title: name };
export const Category = Schema.Struct({ ...category, revision });
export type Category = typeof Category.Type;
export const SaveCategory = Schema.Struct({ ...category, ...edit });
export type SaveCategory = typeof SaveCategory.Type;
/** Its products stay in the shop. */
export const DeleteCategory = Schema.Struct({ id: name, revision, idempotencyKey: name });
export type DeleteCategory = typeof DeleteCategory.Type;

const product = {
  id: name,
  title: name,
  description: Schema.String.check(Schema.isMaxLength(8000)),
  /** The IDs of its categories. */
  categories: Schema.Array(name).check(Schema.isUnique(), Schema.isMaxLength(100)),
  /** The IDs of its images in the library, with the main one first. Empty on a site without Media. */
  images: Schema.Array(MediaId).check(Schema.isUnique(), Schema.isMaxLength(100)),
  active: Schema.Boolean,
};
export const Product = Schema.Struct({ ...product, revision });
export type Product = typeof Product.Type;
export const SaveProduct = Schema.Struct({ ...product, ...edit });
export type SaveProduct = typeof SaveProduct.Type;

export const Fulfilment = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("physical") }),
  Schema.Struct({ kind: Schema.Literal("access"), resource: name }),
]);
export type Fulfilment = typeof Fulfilment.Type;

const variant = {
  id: name,
  productId: name,
  title: name,
  /** The shop's own code for it. No other variant can have it, whatever the capitals. */
  sku: Schema.optionalKey(name),
  fulfilment: Fulfilment,
  /** Picks a rate from each region's tax rule, such as "standard" or "zero". */
  taxClass,
  active: Schema.Boolean,
};
export const Variant = Schema.Struct({ ...variant, revision });
export type Variant = typeof Variant.Type;
export const SaveVariant = Schema.Struct({ ...variant, ...edit });
export type SaveVariant = typeof SaveVariant.Type;

/** The whole list in its new order. One that is left out can end up anywhere in it. */
export const Arrange = Schema.Struct({
  kind: Schema.Literals(["categories", "products", "variants"]),
  ids: Schema.Array(name).check(Schema.isUnique()),
});
export type Arrange = typeof Arrange.Type;

const price = { variantId: name, ...market, amount: positive, active: Schema.Boolean };
export const Price = Schema.Struct({ ...price, revision });
export type Price = typeof Price.Type;
export const SavePrice = Schema.Struct({ ...price, ...edit });
export type SavePrice = typeof SavePrice.Type;

const tax = {
  ...market,
  country,
  mode: TaxMode,
  rates: TaxRates,
  /** Taxes the delivery fee at the rates of the goods it delivers. */
  taxShipping: Schema.Boolean,
};
export const TaxRule = Schema.Struct({ ...tax, revision });
export type TaxRule = typeof TaxRule.Type;
export const SaveTax = Schema.Struct({ ...tax, ...edit });
export type SaveTax = typeof SaveTax.Type;

const shipping = {
  id: name,
  ...market,
  kind: Schema.Literals(["collection", "shipping"]),
  label: name,
  amount: Schema.Natural,
  freeAbove: Schema.optionalKey(Schema.Natural),
  active: Schema.Boolean,
};
export const ShippingRule = Schema.Struct({ ...shipping, revision });
export type ShippingRule = typeof ShippingRule.Type;
export const SaveShipping = Schema.Struct({ ...shipping, ...edit });
export type SaveShipping = typeof SaveShipping.Type;

const discount = {
  code: name,
  ...market,
  label: name,
  active: Schema.Boolean,
  minimumSubtotal: Schema.Natural,
  benefit: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("percent"),
      basisPoints: positive.check(Schema.isLessThanOrEqualTo(10_000)),
    }),
    Schema.Struct({ kind: Schema.Literal("fixed"), amount: positive }),
  ]),
  startsAt: Schema.optionalKey(Schema.Natural),
  endsAt: Schema.optionalKey(Schema.Natural),
};
export const Discount = Schema.Struct({ ...discount, revision });
export type Discount = typeof Discount.Type;
export const SaveDiscount = Schema.Struct({ ...discount, ...edit });
export type SaveDiscount = typeof SaveDiscount.Type;

export const DiscountInput = Schema.Struct({
  ...market,
  customerId: Schema.NullOr(name),
  productId: name,
  variantId: name,
  quantity: positive,
  unitPrice: positive,
});
export type DiscountInput = typeof DiscountInput.Type;
export const DiscountProposal = Schema.NullOr(
  Schema.Struct({
    percentOff: positive.check(Schema.isLessThanOrEqualTo(100)),
    label: name,
  }),
);
export type DiscountProposal = typeof DiscountProposal.Type;

export const CatalogueQuery = Schema.Struct(market);
export type CatalogueQuery = typeof CatalogueQuery.Type;
const { fulfilment, sku } = variant;
export const CatalogueVariant = Schema.Struct({
  id: name,
  title: name,
  sku,
  /** What this visitor pays. */
  unitPrice: positive,
  /** Null at the normal price. Otherwise that price, and the price list that lowered it. */
  reduced: Schema.NullOr(
    Schema.Struct({ from: positive, label: name, endsAt: Schema.NullOr(Schema.Natural) }),
  ),
  /** Null for something that cannot run out. */
  available: Schema.NullOr(Schema.Natural),
  fulfilment,
  taxClass,
});
export type CatalogueVariant = typeof CatalogueVariant.Type;
export const CatalogueProduct = Schema.Struct({
  id: name,
  title: name,
  description: product.description,
  categories: product.categories,
  /** What `site.media.getMany` returns, with the main one first. */
  images: Schema.Array(MediaView),
  variants: Schema.NonEmptyArray(CatalogueVariant),
});
export type CatalogueProduct = typeof CatalogueProduct.Type;
/** What a buyer can choose in one market, in the order staff gave it. */
export const Catalogue = Schema.Struct({
  ...market,
  /** Those with something on sale. */
  categories: Schema.Array(Schema.Struct(category)),
  products: Schema.Array(CatalogueProduct),
  tax: Schema.NullOr(TaxRule),
  shipping: Schema.Array(ShippingRule),
});
export type Catalogue = typeof Catalogue.Type;
