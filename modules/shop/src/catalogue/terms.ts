import { orRefuse } from "@repo/data";
import { type EntryName, published, type Row } from "@repo/data/contract";
import {
  categoriesCollection,
  type Fields,
  productsCollection,
  type SiteDefinition,
  variantFacts,
} from "@repo/definition";
import { WireDate } from "@repo/definition/schema";
import { epochMillis } from "@repo/definition/time";
import { keyOf, textOf } from "@repo/fields";
import { call } from "@repo/module/contract";
import { ask, Call, Database, isOneOf, Jobs, letOthersIn, rowsOf } from "@repo/module/runtime";
import { wordsOf } from "@repo/search";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { Statement } from "effect/sql/Statement";

import { refuseWithoutPrice } from "../prices/set.ts";
import { again, changed } from "../refusals.ts";
import { tagsIn } from "../rules/tags.ts";
import { shopOfSite } from "../site.ts";
import { checkWarnings } from "../stock/warnings.ts";
import { checkKinds } from "../tax/kinds.ts";
import {
  categoriesOfNew,
  namedByCategories,
  PublicationShelves,
  readShelves,
} from "./categories.ts";
import { writeOptions } from "./options.ts";
import { optionsOf } from "./product.ts";
import { takeVariants } from "./variants.ts";

/** What a product can be found by, in one column. */
export const termOf = {
  /** Every product has it, so that all of them are in the order of their time. */
  all: "all",
  category: (id: string) => `c:${id}`,
  tag: (tag: string) => `t:${tag.toLowerCase()}`,
  word: (word: string) => `w:${word}`,
};

const atOnce = 50;

/** Rebuilds product terms after a category, date or release changes. */
export const termsJob = call("shop.write_terms", { input: {}, output: Schema.Void });

/** Hears what changes for visitors, in the transaction of the change. */
export const followCatalogue = Effect.fnUntraced(function* ({
  entries,
}: {
  readonly entries: readonly EntryName[];
}) {
  if (!(yield* Call).release.definition.shop) return;
  const idsIn = (wanted: string) =>
    entries.flatMap(({ collection, id }) => (collection === wanted ? [id] : []));
  const [products, categories] = [idsIn(productsCollection), idsIn(categoriesCollection)];
  if (categories.length) {
    yield* (yield* PublicationShelves).invalidate;
    yield* followCategories(categories);
    yield* yield* (yield* Jobs).save(termsJob, {}, { key: "changes" });
  }
  if (products.length) yield* followProducts(products);
});

/** A new number keeps the change on the list if the previous one is being indexed. */
const listChanges = (
  sql: SqlClient,
  products: Statement<object>,
) => sql`INSERT INTO shop_changed (product)
  SELECT * FROM (${products}) WHERE true
  ON CONFLICT(product) DO UPDATE SET number=excluded.number`;

/** Puts the products that these categories have, had or name on the list. */
const followCategories = Effect.fnUntraced(function* (categories: readonly string[]) {
  const { sql } = yield* Database;
  const { named, findMore } = yield* namedByCategories(categories);
  if (findMore) return yield* listAll;
  yield* listChanges(
    sql,
    sql`${yield* productsIn(categories)}
    UNION SELECT value FROM json_each(${JSON.stringify(named)})`,
  );
});

/** The products that some categories have now. */
const productsIn = Effect.fnUntraced(function* (categories: readonly string[]) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  return sql`SELECT product FROM shop_terms WHERE ${isOneOf(sql, "language", languages)}
    AND ${isOneOf(sql, "term", categories.map(termOf.category))}`;
});

/** Takes what isn't new any more out of the categories that have only new products, once a day. */
export const refreshNew = Effect.gen(function* () {
  if (!(yield* Call).release.definition.shop) return;
  const categories = yield* categoriesOfNew;
  if (!categories.length) return;
  const { sql } = yield* Database;
  yield* listChanges(sql, yield* productsIn(categories));
  yield* yield* (yield* Jobs).save(termsJob, {}, { key: "changes" });
});

/** Updates sale status and search together, including translations that share the variants. */
const followProducts = Effect.fnUntraced(function* (products: readonly string[]) {
  const { sql, batch } = yield* Database;
  const shown = yield* ask(published, "items", {
    collection: productsCollection,
    list: "variants",
    ids: products,
    fields: Object.keys(variantFacts),
  });
  yield* refuseWithoutPrice(shown);
  yield* checkKinds(
    shown.flatMap(({ values: { taxClass } }) => (typeof taxClass === "string" ? [taxClass] : [])),
  );
  const listed = JSON.stringify(shown);
  const taking = yield* takeVariants(
    shown.map(({ entry, item }) => ({ product: entry, variant: item })),
  );
  yield* Effect.catchTag(batch(taking), "RuleBroken", orRefuse);
  const variants = shown.map(({ item }) => item);
  yield* sql`UPDATE shop_variants SET on_sale = ${isOneOf(sql, "id", variants)}
    WHERE ${isOneOf(sql, "product", products)}`;
  yield* yield* checkWarnings(isOneOf(sql, "product", products));
  // One that isn't on sale any more keeps what it had, for the orders that have it.
  yield* sql`UPDATE shop_variants AS v SET barcode = n.value -> 'values' ->> 'barcode',
      grams = n.value -> 'values' ->> 'grams', hs_code = n.value -> 'values' ->> 'hsCode',
      tax_class = n.value -> 'values' ->> 'taxClass'
    FROM json_each(${listed}) n WHERE v.id = n.value ->> 'item'`;
  const shelvesOf = yield* (yield* PublicationShelves).read;
  for (const some of Arr.chunksOf(products, atOnce)) {
    const writes = yield* termWrites(some, shelvesOf);
    yield* Effect.catchTag(batch(writes), "RuleBroken", orRefuse);
  }
});

const Found = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  publishedAt: WireDate,
  categoryIds: Schema.NullOr(Schema.Array(Schema.String)),
  tags: Schema.NullOr(Schema.String),
  variants: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      options: Schema.NullOr(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      ),
      sku: Schema.NullOr(Schema.String),
    }),
  ),
});
const readFound = Schema.decodeUnknownEffect(Found);

/** The short texts that say what something is: its title, and the site's own, such as an author. */
const shortTexts = (own: Fields) => [
  "title",
  ...Object.entries(own).flatMap(([name, field]) =>
    field.kind === "text" && !field.multiline && !field.private ? [name] : [],
  ),
];

/** Higher than any time, so that what staff put first in a category stands before all others. */
const first = 1e15;

const describe = Effect.fnUntraced(function* (
  row: Row,
  language: string,
  shelvesOf: Effect.Success<typeof readShelves>,
) {
  const { fields } = yield* shopOfSite;
  const {
    id,
    title,
    publishedAt,
    categoryIds,
    tags: line,
    variants,
  } = yield* Effect.orDie(readFound(row));
  const words = [...shortTexts(fields), "tags"].flatMap((name) =>
    wordsOf(textOf(row[name] ?? null), language),
  );
  const tags = tagsIn(line);
  const time = epochMillis(publishedAt.$date);
  const own = new Set([termOf.all, ...words.map(termOf.word), ...tags.map(termOf.tag)]);
  const terms = [
    ...[...own].map((term) => [language, term, time, id] as const),
    ...shelvesOf({ id, categoryIds: categoryIds ?? [], tags, time }).map(
      (shelf) =>
        [
          language,
          termOf.category(shelf.id),
          shelf.at === null ? time : first - shelf.at,
          id,
        ] as const,
    ),
  ];
  return {
    terms,
    variants: variants.map((one, place) => {
      const options = optionsOf(one);
      const words = [title, ...Object.values(options), one.sku ?? ""];
      const foundBy = ["", ...wordsOf(words.join(" "), language)].join(" ");
      return [one.id, writeOptions(options), title, place, foundBy] as const;
    }),
  };
});

export const writeTerms = Effect.fn("shop.writeTerms")(function* () {
  if (!(yield* Call).release.definition.shop) return;
  while (yield* again(writeSome)) yield* letOthersIn;
});

/** A value of a statement can have a few MB at most. */
const listedAtOnce = 10_000;

/** Puts every product on the list. */
const listAll = Effect.gen(function* () {
  const { sql } = yield* Database;
  const products = yield* ask(published, "ids", { collection: productsCollection });
  for (const some of Arr.chunksOf(products, listedAtOnce))
    yield* listChanges(sql, sql`SELECT value FROM json_each(${JSON.stringify(some)})`);
});

const readMadeFor = rowsOf(Schema.Struct({ what: Schema.String }));
const readChanges = rowsOf(Schema.Struct({ number: Schema.Int, product: Schema.String }));

/** Puts every product on the list if a release finds them by other texts, or by none. */
export const renewTerms = Effect.fnUntraced(function* ({ shop, languages }: SiteDefinition) {
  const { sql, batch } = yield* Database;
  const own = shortTexts(shop?.fields ?? {}).flatMap((name) => {
    const field = shop?.fields[name];
    return field ? [keyOf(name, field)] : [];
  });
  const madeFor = JSON.stringify(shop ? [languages, own] : null);
  const [made] = yield* readMadeFor(sql`SELECT what FROM shop_terms_made_for`);
  if (made?.what === madeFor) return;
  if (shop) yield* listAll;
  const renewed = shop
    ? [yield* (yield* Jobs).save(termsJob, {}, { key: "changes" })]
    : [sql`DELETE FROM shop_terms`];
  yield* batch([
    ...renewed,
    sql`DELETE FROM shop_terms_made_for`,
    sql`INSERT INTO shop_terms_made_for VALUES (${madeFor})`,
  ]);
});

const termWrites = Effect.fnUntraced(function* (
  products: readonly string[],
  shelvesOf: Effect.Success<typeof readShelves>,
) {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const found = yield* Effect.forEach(languages, (language) =>
    Effect.flatMap(
      ask(published, "read", { collection: productsCollection, ids: products, language }),
      (rows) => Effect.forEach(Object.values(rows), (row) => describe(row, language, shelvesOf)),
    ),
  );
  const all = found.flat();
  // Staff read the first language of the site that a product has.
  const named = new Map(
    all.toReversed().flatMap(({ variants }) => variants.map((one) => [one[0], one] as const)),
  );
  return [
    sql`DELETE FROM shop_terms WHERE ${isOneOf(sql, "product", products)}`,
    sql`INSERT INTO shop_terms (language, term, place, product)
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3
      FROM json_each(${JSON.stringify(all.flatMap(({ terms }) => terms))})`,
    sql`UPDATE shop_variants AS v SET options = n.value ->> 1, title = n.value ->> 2,
        place = n.value ->> 3, found_by = n.value ->> 4
      FROM json_each(${JSON.stringify([...named.values()])}) n
      WHERE v.id = n.value ->> 0`,
    sql`DELETE FROM shop_changed WHERE ${isOneOf(sql, "product", products)}`,
  ];
});

/** Whether there may be more. */
const writeSome = Effect.gen(function* () {
  const { sql, batch, guard } = yield* Database;
  const waiting = yield* readChanges(sql`
    SELECT number, product FROM shop_changed ORDER BY number LIMIT ${atOnce}`);
  if (!waiting.length) return false;
  const products = waiting.map(({ product }) => product);
  const shelvesOf = yield* readShelves;
  const numbers = JSON.stringify(waiting.map(({ number }) => number));
  yield* batch([
    // A publication clears the pending change. A later rebuild gives it another number.
    guard(
      changed,
      sql`SELECT 1 FROM json_each(${numbers})
        WHERE value NOT IN (SELECT number FROM shop_changed)`,
    ),
    ...(yield* termWrites(products, shelvesOf)),
  ]);
  return waiting.length === atOnce;
});
