import type { Where } from "@repo/definition";
import * as Effect from "effect/Effect";

import { filterOf, valueOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import type { Condition } from "../reading/scope.ts";
import { Collections, type SiteCollections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { titleColumn, titleOf } from "../titles/title.ts";

/** D1 takes 32 arguments for a function, and one is the line between the texts. */
const atOnce = 30;
const mostWords = 8;

/** Every word has to be somewhere in the texts of an entry, or in the name that it has from another. */
export function searchFor(
  collections: SiteCollections,
  collection: Collection,
  language: string,
  search: string | null,
): Condition {
  const words = (search ?? "").split(/\s+/u).filter(Boolean).slice(0, mostWords);
  const own = [...collection.fields.values()]
    .filter(
      ({ field }) => field.kind === "text" || field.kind === "slug" || field.kind === "select",
    )
    .map(({ name }) => valueOf(collection, name, "e"));
  const texts = titleOf(collections, collection)?.of
    ? [...own, titleColumn(collections, collection, "e", language)]
    : own;
  if (!words.length) return { text: "1", values: [] };
  const parts = Array.from({ length: Math.ceil(texts.length / atOnce) }, (_, index) =>
    texts.slice(index * atOnce, (index + 1) * atOnce),
  );
  if (!parts.length) return { text: "0", values: [] };
  const hasWord = parts
    .map((part) => `instr(lower(concat_ws(char(10), ${part.join(", ")})), lower(?)) > 0`)
    .join(" OR ");
  return {
    text: words.map(() => `(${hasWord})`).join(" AND "),
    values: words.flatMap((word) => parts.map(() => word)),
  };
}

/** Joins what a list always leaves out with what somebody looks for. */
export const narrow = Effect.fnUntraced(function* (
  collection: Collection,
  language: string,
  scope: string,
  { search, where }: { readonly search: string | null; readonly where: Where },
) {
  const found = searchFor(yield* (yield* Collections).all, collection, language, search);
  const tests = yield* Effect.fromResult(readWhere(collection, where));
  const filter = filterOf(collection, tests, "e");
  return {
    text: `(${scope}) AND ${found.text} AND ${filter.text}`,
    values: [...found.values, ...filter.values],
  } satisfies Condition;
});
