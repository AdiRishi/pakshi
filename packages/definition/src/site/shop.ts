import type { FieldDefinition, Fields } from "../fields/fields.ts";
import { ownNamesOf } from "./own-names.ts";
import type { SiteDefinition } from "./site.ts";

/** What staff write for the shop. Both are content, and `shop/` keeps them apart from the site's. */
export const productsCollection = "shop/products";
export const categoriesCollection = "shop/categories";

/** A site has one shop, and all of it is sold in the first currency of `payments`. */
export const shopCurrency = (payments: SiteDefinition["payments"]) =>
  Object.keys(payments?.currencies ?? {})[0];

const title: FieldDefinition = { kind: "text", translated: true, maxLength: 200 };
const slug = { kind: "slug", from: "title", translated: true } as const satisfies FieldDefinition;

/** A line and no list, because it is quick to type and one cell of a spreadsheet. */
const tags = { kind: "text", optional: true, maxLength: 500 } as const satisfies FieldDefinition;

/** What the shop copies of each variant when its product is published, for tax and delivery. */
export const variantFacts = {
  barcode: { kind: "text", optional: true, maxLength: 64, label: "Barcode" },
  grams: { kind: "number", optional: true, min: 0, label: "Weight in grams" },
  hsCode: {
    kind: "text",
    optional: true,
    maxLength: 14,
    label: "HS or HSN code",
    help: "The number of this kind of goods for customs, and on invoices in India.",
  },
  taxClass: {
    kind: "text",
    optional: true,
    maxLength: 40,
    label: "Kind of goods for the tax",
    help: "Only for goods with another rate than the rest, such as books.",
  },
} as const satisfies Fields;

/**
 * What staff write about the price of a variant. It isn't a part of the product, because it counts as soon
 * as somebody saves it, and one change can be about many products.
 */
export const priceFields = (currency: string) =>
  ({
    price: { kind: "money", currency, label: "Price" },
    recommended: { kind: "money", currency, optional: true, label: "Recommended price" },
  }) as const satisfies Fields;

/** What every product has. The ID of an item in `variants` is the ID of the variant. */
const productFields: Fields = {
  title,
  description: { kind: "richText", translated: true, optional: true },
  images: { kind: "list", label: "Pictures", optional: true, fields: { image: { kind: "image" } } },
  variants: {
    kind: "list",
    fields: {
      options: {
        kind: "list",
        optional: true,
        help: "Such as Size: S. A product that comes in one kind has none.",
        fields: { name: { kind: "text" }, value: { kind: "text" } },
      },
      sku: { kind: "text", optional: true, label: "SKU" },
      ...variantFacts,
      image: { kind: "image", optional: true, label: "Picture" },
    },
  },
  categoryIds: {
    kind: "reference",
    to: categoriesCollection,
    many: true,
    optional: true,
    whenDeleted: "clear",
    label: "Categories",
  },
  tags: { ...tags, help: "Words with commas between them, such as: linen, summer." },
  slug,
};

/** The names that a site can't give to its own fields of a product. */
export const productNames: ReadonlySet<string> = new Set([
  ...Object.keys(productFields),
  // A shop shows a product in the language of the page, so a book can say what it is written in.
  ...ownNamesOf({ made: "content", path: "/" }).filter((name) => name !== "language"),
  "categories",
  "from",
  "options",
]);

/** Products are content like any other, so they have drafts, languages, versions and addresses. */
export const shopCollections = (
  { path, fields }: NonNullable<SiteDefinition["shop"]>,
  names: NonNullable<SiteDefinition["studio"]>["names"] = {},
): SiteDefinition["collections"] => ({
  [productsCollection]: {
    made: "content",
    label: names.products ?? "Products",
    ...(path !== undefined && { path }),
    fields: { ...productFields, ...fields },
  },
  [categoriesCollection]: {
    made: "content",
    label: names.categories ?? "Categories",
    fields: {
      title,
      parentId: {
        kind: "reference",
        to: categoriesCollection,
        optional: true,
        label: "Inside of",
        help: "A category also has the products of those that are inside of it.",
      },
      image: { kind: "image", optional: true, label: "Picture" },
      description: { kind: "text", translated: true, multiline: true, optional: true },
      position: {
        kind: "number",
        optional: true,
        label: "Place in the menu",
        help: "Such as 1 for the first. Those without a number come after it, by their names.",
      },
      rule: {
        kind: "group",
        optional: true,
        label: "Products that come by themselves",
        help: "Beside those that somebody puts into this category.",
        fields: {
          tags: { ...tags, help: "With one of these tags, such as: linen, summer." },
          days: { kind: "number", optional: true, min: 1, label: "New for so many days" },
        },
      },
      onlyInStock: { kind: "boolean", default: false, label: "Hide what is sold out" },
      firstIds: {
        kind: "reference",
        to: productsCollection,
        many: true,
        optional: true,
        whenDeleted: "clear",
        label: "Products that stand first",
        help: "In this order. The others of this category follow, the newest first.",
      },
      slug: { ...slug, under: "parentId" },
    },
  },
});

export const isOfShop = (collection: string) =>
  collection === productsCollection || collection === categoriesCollection;
