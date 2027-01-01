import { published, type Row } from "@repo/data/contract";
import { categoriesCollection, productsCollection } from "@repo/definition";
import { WireImage, WireText } from "@repo/definition/schema";
import { wireMoney } from "@repo/definition/wire";
import { ask, Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import type { Product } from "../contract/index.ts";
import type { Market } from "../contract/pricing.ts";
import { pricesNow } from "../prices/now.ts";
import { tagsIn } from "../rules/tags.ts";
import { shopOfSite } from "../site.ts";
import { freeStock } from "../stock/free.ts";
import { presentCategoryName } from "./categories.ts";

const Text = Schema.NullOr(Schema.String);

/** What every product has, as the data module reads it. */
const ProductRow = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  title: Schema.String,
  description: Schema.NullOr(WireText),
  images: Schema.NullOr(Schema.Array(Schema.Struct({ image: Schema.NullOr(WireImage) }))),
  categoryIds: Schema.NullOr(Schema.Array(Schema.String)),
  tags: Text,
  variants: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      options: Schema.NullOr(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      ),
      sku: Text,
      image: Schema.NullOr(WireImage),
    }),
  ),
});
type ProductRow = typeof ProductRow.Type;
type VariantRow = ProductRow["variants"][number];
const readProduct = Schema.decodeUnknownEffect(ProductRow);
/** Pakshi made the field, so an answer that doesn't fit is a mistake of ours. */
const productOf = (row: Row) => Effect.orDie(readProduct(row));

const noText = { $text: { document: { type: "doc", content: [] }, plain: "" } };

/** Such as `{ Size: "S" }`. */
export const optionsOf = ({ options }: Pick<VariantRow, "options">) =>
  Object.fromEntries((options ?? []).map(({ name, value }) => [name, value]));

/** Each option once, with its values, in the order of the variants. */
const choicesOf = (variants: readonly Pick<VariantRow, "options">[]) =>
  [
    ...Map.groupBy(
      variants.flatMap(({ options }) => options ?? []),
      ({ name }) => name,
    ),
  ].map(([name, all]) => ({ name, values: [...new Set(all.map(({ value }) => value))] }));

/** Turns products into what the site gets, in the same order. One without any price isn't sold. */
export const presentProducts = Effect.fnUntraced(function* (
  rows: readonly Row[],
  language: string | null,
) {
  const { fields, path } = yield* shopOfSite;
  const products = yield* Effect.forEach(rows, productOf);
  const { currency, prices } = yield* pricesNow(
    products.flatMap(({ variants }) => variants.map(({ id }) => id)),
  );
  const money = (minorUnits: number) => wireMoney(minorUnits, currency);
  const maybeMoney = (minorUnits: number | null) =>
    minorUnits === null ? null : money(minorUnits);
  const availability = yield* freeStock(
    products.flatMap(({ variants }) => variants.map(({ id }) => id)),
  );
  const named = [...new Set(products.flatMap(({ categoryIds }) => categoryIds ?? []))];
  const categories = yield* ask(published, "read", {
    collection: categoriesCollection,
    ids: named,
    language,
  });

  const own = [...Object.keys(fields), ...(path === undefined ? [] : ["url", "seo"])];
  const shown = yield* Effect.forEach(products, (product, index) =>
    Effect.gen(function* () {
      const { id, slug, title, description, images, categoryIds, tags, variants } = product;
      const row = rows[index] ?? {};
      const sold = variants.flatMap((variant) => {
        const now = prices.get(variant.id);
        return now ? [{ ...variant, ...now }] : [];
      });
      if (!sold.length) return [];
      // One that isn't published in this language has no name to show.
      const theirs = (categoryIds ?? [])
        .map((one) => categories[one])
        .filter((one) => one !== undefined);
      const seen = {
        ...Struct.pick(row, own),
        id,
        slug,
        title,
        description: description ?? noText,
        images: (images ?? []).flatMap(({ image }) => image ?? []),
        categories: yield* Effect.forEach(theirs, presentCategoryName),
        tags: tagsIn(tags),
        from: money(Math.min(...sold.map(({ price }) => price))),
        options: choicesOf(sold),
        variants: sold.map((variant) => {
          const { given, comesOn, isCounted } = availability(variant.id, 1);
          return {
            id: variant.id,
            sku: variant.sku,
            options: optionsOf(variant),
            price: money(variant.price),
            was: maybeMoney(variant.was),
            recommended: maybeMoney(variant.recommended),
            image: variant.image,
            isCounted,
            inStock: given > 0,
            comesOn,
          };
        }),
      } satisfies Product;
      return [seen];
    }),
  );
  return shown.flat();
});

/** What can be bought, as an order needs it. */
export interface Offered {
  readonly product: string;
  readonly variant: string;
  readonly title: string;
  readonly options: { readonly [name: string]: string };
  readonly image: typeof WireImage.Type | null;
  readonly sku: string | null;
  readonly tags: readonly string[];
  /** For one, in the smallest unit. */
  readonly price: number;
  readonly list: string | null;
}

/** Read each product in the requested language or the first one it is published in. */
export const publishedProducts = Effect.fnUntraced(function* (
  products: readonly string[],
  language: string,
) {
  const { languages } = (yield* Call).release.definition;
  const rows: Row[] = [];
  let missing = [...new Set(products)];
  for (const one of new Set([language, ...languages])) {
    const found = yield* ask(published, "read", {
      collection: productsCollection,
      ids: missing,
      language: one,
    });
    rows.push(...Object.values(found));
    missing = missing.filter((id) => !Object.hasOwn(found, id));
  }
  return yield* Effect.forEach(rows, productOf);
});

/** The variants of these products that are on sale now, by their ID. */
export const offeredBy = Effect.fnUntraced(function* (
  products: readonly string[],
  language: string,
  market?: Market,
  buyer?: string | null,
) {
  const found = yield* publishedProducts(products, language);
  const { prices } = yield* pricesNow(
    found.flatMap(({ variants }) => variants.map(({ id }) => id)),
    market,
    buyer,
  );
  return new Map(
    found.flatMap(({ id, title, images, tags, variants }) =>
      variants.flatMap((variant): readonly (readonly [string, Offered])[] => {
        const now = prices.get(variant.id);
        if (!now) return [];
        const offered = {
          product: id,
          variant: variant.id,
          title,
          options: optionsOf(variant),
          image: variant.image ?? images?.[0]?.image ?? null,
          sku: variant.sku,
          tags: tagsIn(tags),
          price: now.price,
          list: now.list,
        };
        return [[variant.id, offered]];
      }),
    ),
  );
});
