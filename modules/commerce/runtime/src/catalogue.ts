import type { Media } from "@pakshi/media-service";
import type { Database } from "@pakshi/runtime";
import type { Cart, CatalogueQuery, Discount, ShippingRule } from "@repo/commerce-contract";
import { and, asc, eq, sql, type InferSelectModel } from "drizzle-orm";
import { Array, Clock, Effect } from "effect";

import { applyLists, runningLists, type Belongs } from "./price-lists.js";
import {
  categories,
  discounts,
  prices,
  productCategories,
  productImages,
  products,
  shipping,
  stock,
  tax,
  variants,
} from "./tables.js";

type Core = Database["Service"];
/** Undefined on a site without Media. */
type Library = Media["Service"] | undefined;

function method({ freeAbove, ...rule }: InferSelectModel<typeof shipping>): ShippingRule {
  return freeAbove === null ? rule : { ...rule, freeAbove };
}

function discount({ startsAt, endsAt, ...rule }: InferSelectModel<typeof discounts>): Discount {
  return {
    ...rule,
    ...(startsAt !== null && { startsAt }),
    ...(endsAt !== null && { endsAt }),
  };
}

/** Leaves out a code that nobody gave. */
const coded = <Row extends { readonly sku: string | null }>({ sku, ...row }: Row) => ({
  ...row,
  ...(sku !== null && { sku }),
});

type Category = InferSelectModel<typeof categories>;
type Membership = InferSelectModel<typeof productCategories>;

/** The categories of each product, in the order staff gave the categories. */
function categoriesOf(all: readonly Pick<Category, "id">[], memberships: readonly Membership[]) {
  const found = Map.groupBy(memberships, ({ productId }) => productId);
  return (productId: string) => {
    const own = new Set(found.get(productId)?.map(({ categoryId }) => categoryId));
    return all.flatMap(({ id }) => (own.has(id) ? [id] : []));
  };
}

type Images = Pick<InferSelectModel<typeof productImages>, "productId" | "imageId">;

function imagesOf(all: readonly Images[]) {
  const found = Map.groupBy(all, ({ productId }) => productId);
  return (productId: string) => found.get(productId)?.map(({ imageId }) => imageId) ?? [];
}

const pictures = ({ db }: Core) =>
  db
    .select({ productId: productImages.productId, imageId: productImages.imageId })
    .from(productImages)
    .orderBy(asc(productImages.position));

/** Everything staff have entered, whether it is on sale or not. */
export const overview = Effect.fnUntraced(function* (database: Core, media: Library) {
  const { db, batch } = database;
  const [category, membership, images, product, variant, price, taxes, methods, rules] =
    yield* batch([
      db.select().from(categories).orderBy(asc(categories.position), asc(categories.id)),
      db.select().from(productCategories),
      pictures(database),
      db.select().from(products).orderBy(asc(products.position), asc(products.id)),
      db.select().from(variants).orderBy(asc(variants.position), asc(variants.id)),
      db
        .select()
        .from(prices)
        .orderBy(asc(prices.market), asc(prices.currency), asc(prices.variantId)),
      db.select().from(tax).orderBy(asc(tax.market), asc(tax.currency)),
      db
        .select()
        .from(shipping)
        .orderBy(asc(shipping.market), asc(shipping.currency), asc(shipping.id)),
      db
        .select()
        .from(discounts)
        .orderBy(asc(discounts.market), asc(discounts.currency), asc(discounts.code)),
    ]);
  const within = categoriesOf(category, membership);
  const shown = imagesOf(media ? images : []);
  return {
    categories: category,
    products: product.map((item) => ({
      ...item,
      categories: within(item.id),
      images: shown(item.id),
    })),
    variants: variant.map(coded),
    prices: price,
    taxes,
    shipping: methods.map(method),
    discounts: rules.map(discount),
  };
});

/** Each variant on sale in one market. In a batch, two columns with the same name need an alias. */
const listing = ({ db }: Core, { market, currency }: CatalogueQuery, only?: readonly string[]) =>
  db
    .select({
      productId: variants.productId,
      variantId: prices.variantId,
      title: products.title,
      variantTitle: sql<string>`${variants.title}`.as("variant_title"),
      sku: variants.sku,
      fulfilment: variants.fulfilment,
      taxClass: variants.taxClass,
      variantRevision: variants.revision,
      unitPrice: prices.amount,
      available: sql<
        number | null
      >`CASE WHEN json_extract(${variants.fulfilment},'$.kind')='physical'
        THEN COALESCE(${stock.onHand}-${stock.held},0) END`.as("available"),
    })
    .from(prices)
    .innerJoin(variants, eq(variants.id, prices.variantId))
    .innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(stock, eq(stock.variantId, variants.id))
    .where(
      and(
        eq(prices.market, market),
        eq(prices.currency, currency),
        eq(prices.active, true),
        eq(variants.active, true),
        eq(products.active, true),
        // D1 allows 100 bound values, and a cart can have 100 lines.
        only && sql`${variants.id} IN (SELECT value FROM json_each(${JSON.stringify(only)}))`,
      ),
    )
    .orderBy(asc(variants.position), asc(variants.id));

const taxFor = ({ db }: Core, { market, currency }: CatalogueQuery) =>
  db
    .select()
    .from(tax)
    .where(and(eq(tax.market, market), eq(tax.currency, currency)));

export const catalogue = Effect.fnUntraced(function* (
  database: Core,
  media: Library,
  { market, currency }: CatalogueQuery,
  belongs: Belongs,
) {
  const { db, batch } = database;
  const now = yield* Clock.currentTimeMillis;
  const [lists, items, found, category, membership, images, taxes, methods] = yield* batch([
    runningLists(database, { market, currency }, now),
    listing(database, { market, currency }),
    db
      .select({ id: products.id, title: products.title, description: products.description })
      .from(products)
      .where(eq(products.active, true))
      .orderBy(asc(products.position), asc(products.id)),
    db
      .select({ id: categories.id, title: categories.title })
      .from(categories)
      .orderBy(asc(categories.position), asc(categories.id)),
    db.select().from(productCategories),
    pictures(database),
    taxFor(database, { market, currency }),
    db
      .select()
      .from(shipping)
      .where(
        and(
          eq(shipping.market, market),
          eq(shipping.currency, currency),
          eq(shipping.active, true),
        ),
      )
      .orderBy(asc(shipping.id)),
  ]);
  const within = categoriesOf(category, membership);
  const priced = yield* applyLists(items, lists, belongs);
  const sold = Map.groupBy(priced, ({ productId }) => productId);
  const onSale = found.flatMap((product) => {
    const offers = sold.get(product.id) ?? [];
    if (!Array.isArrayNonEmpty(offers)) return [];
    const variants = Array.map(
      offers,
      ({ variantId, variantTitle, sku, unitPrice, reduced, available, fulfilment, taxClass }) =>
        coded({
          id: variantId,
          title: variantTitle,
          sku,
          unitPrice,
          reduced,
          available,
          fulfilment,
          taxClass,
        }),
    );
    return [{ ...product, categories: within(product.id), variants }];
  });
  const shown = imagesOf(images);
  const views = media ? yield* media.views(onSale.flatMap(({ id }) => shown(id))) : [];
  const library = new Map(views.map((image) => [image.id, image]));
  const filled = new Set(onSale.flatMap((product) => product.categories));
  return {
    market,
    currency,
    categories: category.filter(({ id }) => filled.has(id)),
    products: onSale.map((product) => ({
      ...product,
      images: shown(product.id).flatMap((id) => library.get(id) ?? []),
    })),
    tax: taxes[0] ?? null,
    shipping: methods.map(method),
  };
});

/** What a cart's price depends on, as it is now. */
export const terms = Effect.fnUntraced(function* (
  database: Core,
  { market, currency, lines, discountCode, delivery }: Cart,
  belongs: Belongs,
) {
  const { db, batch } = database;
  const ids = lines.map((line) => line.variantId);
  const now = yield* Clock.currentTimeMillis;
  const [lists, items, taxes, methods, rules] = yield* batch([
    runningLists(database, { market, currency }, now),
    listing(database, { market, currency }, ids),
    taxFor(database, { market, currency }),
    db
      .select()
      .from(shipping)
      .where(
        and(
          eq(shipping.market, market),
          eq(shipping.currency, currency),
          eq(shipping.active, true),
          sql`${shipping.id} = ${delivery?.methodId ?? null}`,
        ),
      ),
    db
      .select()
      .from(discounts)
      .where(
        and(
          eq(discounts.market, market),
          eq(discounts.currency, currency),
          eq(discounts.active, true),
          sql`${discounts.code} = ${discountCode ?? null}`,
        ),
      ),
  ]);
  return {
    offers: new Map(
      (yield* applyLists(items, lists, belongs)).map((offer) => [offer.variantId, offer]),
    ),
    tax: taxes[0],
    method: methods.map(method)[0],
    discount: rules.map(discount)[0],
  };
});
export type Terms = Effect.Success<ReturnType<typeof terms>>;
export type Offer = Terms["offers"] extends Map<string, infer Item> ? Item : never;
