import { drafts } from "@repo/data/contract";
import { productsCollection } from "@repo/definition";
import { optionLabel } from "@repo/definition/values";
import { wireMoney } from "@repo/definition/wire";
import { ask, Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { publishedProducts } from "../catalogue/product.ts";
import type { StaffInput } from "../contract/staff.ts";
import { shopOfSite } from "../site.ts";
import { showProductPrices } from "./product-prices.ts";

/** A draft may have no sizes yet, and sizes without a price. */
const readDraft = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: Schema.String,
    variants: Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          id: Schema.String,
          options: Schema.NullOr(
            Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.String) })),
          ),
        }),
      ),
    ),
  }),
);

const draftProducts = Effect.fnUntraced(function* (products: readonly string[], language: string) {
  if (!products.length) return [];
  const { items } = yield* ask(drafts, "list", {
    collection: productsCollection,
    language,
    where: { id: { in: products } },
    orderBy: [],
    withPrivate: false,
    limit: products.length,
    cursor: null,
  });
  return yield* Effect.forEach(items, (row) => Effect.orDie(readDraft(row)));
});

/** Staff edit the regular price, even while buyers get a lower one from a price list. */
export const showPrices = Effect.fnUntraced(function* ({
  products,
}: StaffInput<"shop.price_list">) {
  const { currency } = yield* shopOfSite;
  const [language] = (yield* Call).release.definition.languages;
  const published = yield* publishedProducts(products, language);
  const there = new Set(published.map(({ id }) => id));
  const others = products.filter((product) => !there.has(product));
  const written = yield* draftProducts(others, language);
  const regular = yield* showProductPrices({ products });
  const prices = new Map(regular.map(({ variant, price }) => [variant, price]));
  return [...published, ...written].flatMap(({ id: product, variants }) => {
    if (!variants?.length) return [];
    const sizes = variants.map(({ id: variant, options }) => ({
      variant,
      name: optionLabel((options ?? []).map(({ value }) => value ?? "")),
      price: prices.get(variant) ?? null,
    }));
    const amounts = sizes.flatMap(({ price }) => price?.$money[0] ?? []);
    return [
      {
        product,
        from: amounts.length ? wireMoney(Math.min(...amounts), currency) : null,
        to: amounts.length ? wireMoney(Math.max(...amounts), currency) : null,
        variants: sizes,
      },
    ];
  });
});
