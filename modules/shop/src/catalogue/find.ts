import { chooseLanguage } from "@repo/data";
import { published } from "@repo/data/contract";
import { productsCollection } from "@repo/definition";
import {
  afterPosition,
  ask,
  checkPage,
  Database,
  type HowMuch,
  rowsOf,
  takePage,
} from "@repo/module/runtime";
import { wordsOf } from "@repo/search";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ShopInput } from "../contract/index.ts";
import { havingAll } from "../finding/terms.ts";
import { heldByOthers } from "../orders/held.ts";
import { selectedMarket } from "../prices/markets.ts";
import { shopOfSite } from "../site.ts";
import { available } from "../stock/free.ts";
import { findCategory } from "./categories.ts";
import { presentProducts } from "./product.ts";
import { termOf } from "./terms.ts";

export const getProduct = Effect.fn("shop.products.get")(function* ({
  by,
  language,
}: ShopInput<"shop.products.get">) {
  yield* shopOfSite;
  const row = yield* ask(published, "find", {
    collection: productsCollection,
    by: "id" in by ? by : { key: { slug: by.slug } },
    language,
  });
  if (!row) return null;
  const [product] = yield* presentProducts([row], language);
  return product ?? null;
});

export const listProducts = Effect.fn("shop.products.list")(function* ({
  category,
  search,
  tag = null,
  options = {},
  inStock = false,
  language,
  ...listing
}: ShopInput<"shop.products.list">) {
  yield* shopOfSite;
  const inLanguage = yield* chooseLanguage(language);
  const words = wordsOf(search ?? "", inLanguage);
  const wanted = Object.entries(options);
  if (
    category === null &&
    !words.length &&
    tag === null &&
    !wanted.length &&
    !inStock &&
    (yield* selectedMarket).id === "default"
  ) {
    const page = yield* ask(published, "list", {
      collection: productsCollection,
      language,
      ...listing,
    });
    return { ...page, items: yield* presentProducts(page.items, language) };
  }
  const asked = yield* checkPage(listing);
  const found = category === null ? null : yield* findCategory(category, inLanguage);
  if (category !== null && found === null)
    return { items: [], nextCursor: null, total: listing.total ? 0 : null };
  const { ids, nextCursor, total } = yield* findByWords(
    found === null ? termOf.all : termOf.category(found.id),
    {
      words,
      tag,
      options: wanted,
      inStock: inStock || found?.onlyInStock === true,
    },
    { ...asked, language: inLanguage },
  );
  const rows = yield* ask(published, "read", { collection: productsCollection, ids, language });
  const items = yield* presentProducts(
    ids.map((id) => rows[id]).filter((row) => row !== undefined),
    language,
  );
  return { items, nextCursor, total };
});

interface Wanted {
  readonly words: readonly string[];
  readonly tag: string | null;
  /** Such as `["Size", "M"]`. One variant has to have all of them. */
  readonly options: readonly (readonly [name: string, value: string])[];
  readonly inStock: boolean;
}

/** Whether the product of `t` has a variant on sale that fits. */
const hasVariant = Effect.fnUntraced(function* ({ options, inStock }: Wanted) {
  const { sql } = yield* Database;
  const market = yield* selectedMarket;
  const conditions = [
    sql`v.product = t.product AND v.on_sale = 1`,
    sql`EXISTS (SELECT 1 FROM shop_prices p WHERE p.variant = v.id AND p.market = ${market.id}
      AND p.currency = ${market.currency} AND p.price IS NOT NULL)`,
    ...(inStock
      ? [
          sql`(v.stock IS NULL OR ${yield* available} > ${yield* heldByOthers("stock", "v.id", null)})`,
        ]
      : []),
    ...options.map(
      ([name, value]) => sql`EXISTS (SELECT 1 FROM json_each(v.options) o
        WHERE o.key = ${name} AND o.value = ${value})`,
    ),
  ];
  return sql<object>`EXISTS (SELECT 1 FROM shop_variants v WHERE ${sql.and(conditions)})`;
});

const readTotal = rowsOf(Schema.Struct({ total: Schema.Int }));
const readMatches = rowsOf(Schema.Struct({ product: Schema.String, place: Schema.Int }));

/** The products with a term that have all of this too, the first in their place first. */
const findByWords = Effect.fnUntraced(function* (
  among: string,
  wanted: Wanted,
  {
    language,
    limit,
    cursor,
    skip = 0,
    onlyCounts = false,
  }: HowMuch & { readonly language: string },
) {
  const { sql } = yield* Database;
  const { where, isShort } = yield* havingAll(
    [
      ...wanted.words.map((word) => ({ text: termOf.word(word), isStart: true })),
      ...(wanted.tag === null ? [] : [{ text: termOf.tag(wanted.tag), isStart: false }]),
    ],
    {
      rows: sql`shop_terms WHERE language = ${language}`,
      owner: sql`product`,
      of: sql`t.product`,
    },
  );
  const matching = sql`shop_terms t
    WHERE t.language = ${language} AND t.term = ${among} AND ${where} AND ${yield* hasVariant(wanted)}`;
  const [counted] = onlyCounts
    ? yield* readTotal(sql`SELECT count(*) AS total FROM ${matching}`)
    : [];
  const found = yield* readMatches(sql`
    SELECT t.product, t.place FROM ${matching}
      AND ${afterPosition(sql, cursor, sql`(t.place, t.product)`, "desc")}
    ORDER BY ${sql.literal(isShort ? "+" : "")}t.place DESC, t.product DESC
    LIMIT ${limit + 1} OFFSET ${skip}`);
  const { items, nextCursor } = takePage(found, ({ place, product }) => [place, product], limit);
  return { ids: items.map(({ product }) => product), nextCursor, total: counted?.total ?? null };
});
