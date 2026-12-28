import { chooseLanguage } from "@repo/data";
import { published, type Row } from "@repo/data/contract";
import { categoriesCollection } from "@repo/definition";
import { WireImage } from "@repo/definition/schema";
import { day } from "@repo/definition/values";
import { textOf } from "@repo/fields";
import { ask, Call } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Category, CategoryName, ShopInput } from "../contract/index.ts";
import { isSameTag, tagsIn } from "../rules/tags.ts";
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
  rule: Schema.NullOr(
    Schema.Struct({ tags: Schema.NullOr(Schema.String), days: Schema.NullOr(Schema.Finite) }),
  ),
  onlyInStock: Schema.Boolean,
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
  const shown = new Set<string>();
  const present = (
    { id, slug, title, image, description }: CategoryRow,
    parent: string | null,
  ): readonly Category[] => {
    if (shown.has(id)) return [];
    shown.add(id);
    const others = inside.get(id) ?? [];
    return [
      { slug, title, parent, image, description },
      ...others.flatMap((one) => present(one, slug)),
    ];
  };
  const known = new Set(all.map(({ id }) => id));
  const isInside = ({ parentId }: CategoryRow) => parentId !== null && known.has(parentId);
  // One stands by itself if the one above isn't online, or if they are inside of each other.
  return [...all.filter((one) => !isInside(one)), ...all].flatMap((one) => present(one, null));
});

/** A category by its slug in a language, as far as a list of its products needs it. */
export const findCategory = Effect.fnUntraced(function* (slug: string, language: string) {
  const row = yield* ask(published, "find", {
    collection: categoriesCollection,
    by: { key: { slug } },
    language,
  });
  return row && { id: textOf(row["id"]), onlyInStock: row["onlyInStock"] === true };
});

const hasRule = ({ rule }: CategoryRow) =>
  rule !== null && (tagsIn(rule.tags).length > 0 || rule.days !== null);

/** Which products some categories name themselves, and whether any other can belong to them too. */
export const namedByCategories = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { languages } = (yield* Call).release.definition;
  const found = yield* Effect.forEach(languages, (language) =>
    ask(published, "read", { collection: categoriesCollection, ids, language }),
  );
  const rows = yield* Effect.orDie(readCategories(found.flatMap((some) => Object.values(some))));
  return { named: rows.flatMap(({ firstIds }) => firstIds ?? []), findMore: rows.some(hasRule) };
});

/** What a category can find a product by. */
interface Shelved {
  readonly id: string;
  readonly categoryIds: readonly string[];
  readonly tags: readonly string[];
  /** When it was published, in milliseconds since 1970. */
  readonly time: number;
}
const fitsRule = (category: CategoryRow, { tags, time }: Shelved, now: number) => {
  if (!category.rule || !hasRule(category)) return false;
  const { days } = category.rule;
  const wanted = tagsIn(category.rule.tags);
  return (
    (!wanted.length || wanted.some((one) => tags.some((tag) => isSameTag(one, tag)))) &&
    (days === null || time > now - days * day)
  );
};

/** The categories whose products are only new for a while. */
export const categoriesOfNew = Effect.gen(function* () {
  const { languages } = (yield* Call).release.definition;
  const rows = (yield* Effect.forEach(languages, readAll)).flat();
  return [...new Set(rows.flatMap(({ id, rule }) => (rule?.days ? [id] : [])))];
});

/** Says in which categories a product is, and at which place of each it stands first. */
export const readShelves = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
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
  return (product: Shelved) => {
    const { id: name, categoryIds } = product;
    const naming = [...all.values()].filter(
      (category) => category.firstIds?.includes(name) || fitsRule(category, product, now),
    );
    const own = [...categoryIds, ...naming.map(({ id }) => id)].flatMap((id) => upwards(id));
    return [...new Set(own)].map(({ id, firstIds }) => {
      const at = firstIds?.indexOf(name) ?? -1;
      return { id, at: at < 0 ? null : at };
    });
  };
});

/** A file publishes its products one at a time within a single transaction. */
export const PublicationShelves = Context.Reference<{
  readonly read: typeof readShelves;
  readonly invalidate: Effect.Effect<void>;
}>("@repo/shop/PublicationShelves", {
  defaultValue: () => ({ read: readShelves, invalidate: Effect.void }),
});
