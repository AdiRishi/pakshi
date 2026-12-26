import { chooseLanguage, Published } from "@repo/data";
import type { Row } from "@repo/data/contract";
import { categoriesCollection } from "@repo/definition";
import { textOf } from "@repo/fields";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Category, ShopInput } from "../contract/index.ts";
import { shopOfSite } from "../site.ts";

const mostAtOnce = 100;

const read = Schema.decodeUnknownEffect(
  Schema.Struct({ slug: Schema.String, title: Schema.String }),
);
export const presentCategory = (row: Row): Effect.Effect<Category> => Effect.orDie(read(row));

/** A shop has a few, so a menu gets all of them. */
export const listCategories = Effect.fn("shop.categories")(function* ({
  language,
}: ShopInput<"shop.categories">) {
  yield* shopOfSite;
  const published = yield* Published;
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page: Effect.Success<ReturnType<typeof published.list>> = yield* published.list(
      categoriesCollection,
      { language, limit: mostAtOnce, cursor, page: null, total: false, isAll: true },
    );
    rows.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  const { compare } = new Intl.Collator(yield* chooseLanguage(language));
  return (yield* Effect.forEach(rows, presentCategory)).toSorted((one, other) =>
    compare(one.title, other.title),
  );
});

/** The ID of a category, by its slug in a language. */
export const findCategory = Effect.fnUntraced(function* (slug: string, language: string) {
  const row = yield* (yield* Published).find(categoriesCollection, { key: { slug } }, language);
  return row && textOf(row["id"]);
});
