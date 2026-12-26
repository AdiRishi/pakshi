import { chooseLanguage } from "@repo/data";
import { published, type Row } from "@repo/data/contract";
import { categoriesCollection } from "@repo/definition";
import { WireImage } from "@repo/definition/schema";
import { textOf } from "@repo/fields";
import { ask, Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Category, CategoryName, ShopInput } from "../contract/index.ts";
import { shopOfSite } from "../site.ts";

const mostAtOnce = 100;

const Name = Schema.Struct({ slug: Schema.String, title: Schema.String });
const readName = Schema.decodeUnknownEffect(Name);
export const presentCategoryName = (row: Row): Effect.Effect<CategoryName> =>
  Effect.orDie(readName(row));

const CategoryRow = Schema.Struct({
  id: Schema.String,
  ...Name.fields,
  parentId: Schema.NullOr(Schema.String),
  image: Schema.NullOr(WireImage),
  description: Schema.NullOr(Schema.String),
  position: Schema.NullOr(Schema.Finite),
  firstIds: Schema.NullOr(Schema.Array(Schema.String)),
});
type CategoryRow = typeof CategoryRow.Type;
/** Pakshi made the fields, so an answer that doesn't fit is a mistake of ours. */
const readCategories = Schema.decodeUnknownEffect(Schema.Array(CategoryRow));

/** All categories that are published in a language. A shop has a few. */
const readAll = Effect.fnUntraced(function* (language: string | null) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  do {
    const page: { readonly items: readonly Row[]; readonly nextCursor: string | null } = yield* ask(
      published,
      "list",
      { collection: categoriesCollection, language, limit: mostAtOnce, cursor, isAll: true },
    );
    rows.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== null);
  return yield* Effect.orDie(readCategories(rows));
});

/** Each category in its place, and after it those that are inside of it. */
export const listCategories = Effect.fn("shop.categories")(function* ({
  language,
}: ShopInput<"shop.categories">) {
  yield* shopOfSite;
  const { compare } = new Intl.Collator(yield* chooseLanguage(language));
  const all = (yield* readAll(language)).toSorted(
    (one, other) =>
      (one.position ?? Infinity) - (other.position ?? Infinity) || compare(one.title, other.title),
  );
  const inside = Map.groupBy(all, ({ parentId }) => parentId);
  const present = (
    { id, slug, title, image, description }: CategoryRow,
    parent: string | null,
  ): readonly Category[] => [
    { slug, title, parent, image, description },
    ...(inside.get(id) ?? []).flatMap((one) => present(one, slug)),
  ];
  return (inside.get(null) ?? []).flatMap((one) => present(one, null));
});

/** The ID of a category, by its slug in a language. */
export const findCategory = Effect.fnUntraced(function* (slug: string, language: string) {
  const row = yield* ask(published, "find", {
    collection: categoriesCollection,
    by: { key: { slug } },
    language,
  });
  return row && textOf(row["id"]);
});

/** Which products some categories name themselves, to have them first. */
export const namedByCategories = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { languages } = (yield* Call).release.definition;
  const found = yield* Effect.forEach(languages, (language) =>
    ask(published, "read", { collection: categoriesCollection, ids, language }),
  );
  const rows = yield* Effect.orDie(readCategories(found.flatMap((some) => Object.values(some))));
  return rows.flatMap(({ firstIds }) => firstIds ?? []);
});

/** Says in which categories a product is, and at which place of each it stands first. */
export const readShelves = Effect.gen(function* () {
  const { languages } = (yield* Call).release.definition;
  const rows = (yield* Effect.forEach(languages, readAll)).flat();
  const all = new Map(rows.map((row) => [row.id, row]));
  /** A category, and those that it is inside of. */
  const upwards = (id: string, passed: readonly string[] = []): readonly CategoryRow[] => {
    const category = all.get(id);
    if (!category || passed.includes(id)) return [];
    const { parentId } = category;
    return [category, ...(parentId === null ? [] : upwards(parentId, [...passed, id]))];
  };
  return (product: string, chosen: readonly string[]) => {
    const naming = [...all.values()].filter(({ firstIds }) => firstIds?.includes(product));
    const own = [...chosen, ...naming.map(({ id }) => id)].flatMap((id) => upwards(id));
    return [...new Set(own)].map(({ id, firstIds }) => {
      const at = firstIds?.indexOf(product) ?? -1;
      return { id, at: at < 0 ? null : at };
    });
  };
});
