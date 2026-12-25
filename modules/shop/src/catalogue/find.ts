import { Published } from "@repo/data";
import { categoriesCollection, productsCollection } from "@repo/definition";
import { Call, Database, Refusal } from "@repo/runtime";
import { wordsOf } from "@repo/search/words";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import type { ShopInput } from "../contract/index.ts";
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
  // A word that somebody still types finds the longer ones too. Few products have a long word, so
  // it starts from those.
  const longest = words.toSorted((one, other) => other.length - one.length);
  const terms = longest.map((word): readonly [from: string, to: string] => [
    termOf.word(word),
    `${termOf.word(word)}\u{10FFFF}`,
  ]);
  if (category !== null) {
    const id = yield* findCategory(category, inLanguage);
    if (id === null) return { items: [], nextCursor: null };
    terms.push([termOf.category(id), termOf.category(id)]);
  }
  const { ids, nextCursor } = yield* findByTerms(terms, inLanguage, limit, cursor);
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

/** The products that have all of these, each between two terms, the newest first. */
const findByTerms = Effect.fnUntraced(function* (
  terms: readonly (readonly [from: string, to: string])[],
  language: string,
  limit: number,
  cursor: string | null,
) {
  const { sql } = yield* Database;
  const [first = ["", ""], ...others] = terms;
  const [time = "", after = ""] = cursor?.split(" ") ?? [];
  const has = ([from, to]: readonly [string, string]): Statement<object> =>
    sql`EXISTS (SELECT 1 FROM shop_terms o WHERE o.product = t.product
      AND o.language = ${language} AND o.term >= ${from} AND o.term <= ${to})`;
  // One term is in the order of the time already, so SQLite stops once the page is full.
  const isOne = first[0] === first[1];
  const rows = yield* sql<{ product: string; published_at: number }>`
    SELECT ${sql.literal(isOne ? "" : "DISTINCT")} t.product, t.published_at FROM shop_terms t
    WHERE t.language = ${language}
      AND ${isOne ? sql`t.term = ${first[0]}` : sql`t.term >= ${first[0]} AND t.term <= ${first[1]}`}
      AND ${
        cursor === null ? sql`1` : sql`(t.published_at, t.product) < (${Number(time)}, ${after})`
      }
      AND ${others.length ? sql.and(others.map(has)) : sql`1`}
    ORDER BY t.published_at DESC, t.product DESC LIMIT ${limit + 1}`;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    ids: page.map(({ product }) => product),
    nextCursor: rows.length > limit && last ? `${last.published_at} ${last.product}` : null,
  };
});
