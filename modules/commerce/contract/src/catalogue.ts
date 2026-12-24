import { Schema } from "effect";

import { country, edit, market, name, positive, revision, taxClass } from "./common.ts";

const product = {
  id: name,
  title: name,
  description: Schema.String.check(Schema.isMaxLength(8000)),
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
  fulfilment: Fulfilment,
  /** Picks a rate from each region's tax rule, such as "standard" or "zero". */
  taxClass,
  active: Schema.Boolean,
};
export const Variant = Schema.Struct({ ...variant, revision });
export type Variant = typeof Variant.Type;
export const SaveVariant = Schema.Struct({ ...variant, ...edit });
export type SaveVariant = typeof SaveVariant.Type;

const price = { variantId: name, ...market, amount: positive, active: Schema.Boolean };
export const Price = Schema.Struct({ ...price, revision });
export type Price = typeof Price.Type;
export const SavePrice = Schema.Struct({ ...price, ...edit });
export type SavePrice = typeof SavePrice.Type;

export const rateBps = Schema.Natural.check(Schema.isLessThanOrEqualTo(10_000));
const tax = {
  ...market,
  country,
  mode: Schema.Literals(["inclusive", "exclusive"]),
  /** The rate in basis points for each tax class. */
  rates: Schema.Record(taxClass, rateBps),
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
export const CatalogueItem = Schema.Struct({
  productId: name,
  variantId: name,
  title: name,
  variantTitle: name,
  description: product.description,
  fulfilment: Fulfilment,
  taxClass,
  unitPrice: positive,
  available: Schema.NullOr(Schema.Natural),
});
export type CatalogueItem = typeof CatalogueItem.Type;
export const Catalogue = Schema.Struct({
  ...market,
  items: Schema.Array(CatalogueItem),
  tax: Schema.NullOr(TaxRule),
  shipping: Schema.Array(ShippingRule),
});
export type Catalogue = typeof Catalogue.Type;
