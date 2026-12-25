import { Published } from "@repo/data";
import { categoriesCollection, productsCollection } from "@repo/definition";
import { Call, Database, Refusal } from "@repo/runtime";
import { wordsOf } from "@repo/search/words";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ShopInput } from "../contract/index.ts";
import { after, pageOf } from "../finding/pages.ts";
import { havingAll } from "../finding/terms.ts";
import { shopOfSite } from "../site.ts";
import { presentProducts } from "./product.ts";
import { termOf } from "./terms.ts";

const mostAtOnce = 100;

export const getProduct = Effect.fn("shop.products.get")(function* ({
  by,
  language,
}: ShopInput<"shop.products.get">) {
  yield* shopOfSite;
  const row = yield* (yield* Published).find(
    productsCollection,
    "id" in by ? by : { key: { slug: by.slug } },
    language,
  );
  if (!row) return null;
  const [product] = yield* presentProducts([row], language);
  return product ?? null;
});

export const listProducts = Effect.fn("shop.products.list")(function* ({
  category,
  search,
  limit,
  cursor,
  language,
}: ShopInput<"shop.products.list">) {
  yield* shopOfSite;
  const published = yield* Published;
  const inLanguage = language ?? (yield* Call).release.definition.languages[0];
  const words = wordsOf(search ?? "", inLanguage);
  if (category === null && !words.length) {
    const page = yield* published.list(productsCollection, { language, limit, cursor });
    return { ...page, items: yield* presentProducts(page.items, language) };
  }

  if (limit < 1 || limit > mostAtOnce)
    return yield* new Refusal({
      code: "invalid",
      message: `limit is ${limit}, and can be from 1 to ${mostAtOnce}.`,
      fix: "Use nextCursor for the rest.",
    });
  const id = category === null ? null : yield* findCategory(category, inLanguage);
  if (category !== null && id === null) return { items: [], nextCursor: null };
  const { ids, nextCursor } = yield* findByWords(
    id === null ? termOf.all : termOf.category(id),
    words,
    { language: inLanguage, limit, cursor },
  );
  const rows = yield* published.read(productsCollection, ids, language);
  const items = yield* presentProducts(
    ids.map((id) => rows.get(id)).filter((row) => row !== undefined),
    language,
  );
  return { items, nextCursor };
});

const readTitle = Schema.decodeUnknownEffect(
  Schema.Struct({ id: Schema.String, title: Schema.String }),
);

/** A shop has a few categories, so they are looked through. */
const findCategory = Effect.fnUntraced(function* (title: string, language: string) {
  const published = yield* Published;
  let cursor: string | null = null;
  do {
    const page: Effect.Success<ReturnType<typeof published.list>> = yield* published.list(
      categoriesCollection,
      { language, limit: mostAtOnce, cursor },
    );
    for (const item of page.items) {
      const category = yield* Effect.orDie(readTitle(item));
      if (category.title === title) return category.id;
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return null;
});

/** The products with a term that have all of these words too, the newest first. */
const findByWords = Effect.fnUntraced(function* (
  among: string,
  words: readonly string[],
  { language, limit, cursor }: { language: string; limit: number; cursor: string | null },
) {
  const { sql } = yield* Database;
  const { where, isShort } = yield* havingAll(
    words.map((word) => ({ text: termOf.word(word), isStart: true })),
    {
      rows: sql`shop_terms WHERE language = ${language}`,
      owner: sql`product`,
      of: sql`t.product`,
    },
  );
  const found = yield* sql<{ product: string; published_at: number }>`
    SELECT t.product, t.published_at FROM shop_terms t
    WHERE t.language = ${language} AND t.term = ${among} AND ${where}
      AND ${after(sql, cursor, { time: "t.published_at", id: "t.product" })}
    ORDER BY ${sql.literal(isShort ? "+" : "")}t.published_at DESC, t.product DESC
    LIMIT ${limit + 1}`;
  const { items, nextCursor } = pageOf(
    found,
    ({ published_at: time, product }) => [time, product],
    limit,
  );
  return { ids: items.map(({ product }) => product), nextCursor };
});
