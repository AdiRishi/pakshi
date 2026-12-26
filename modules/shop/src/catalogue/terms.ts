import { orRefuse } from "@repo/data";
import { type EntryName, published, type Row } from "@repo/data/contract";
import {
  type Fields,
  productsCollection,
  type SiteDefinition,
  variantFacts,
} from "@repo/definition";
import { WireDate } from "@repo/definition/schema";
import { keyOf, textOf } from "@repo/fields";
import { call } from "@repo/module/contract";
import { ask, Call, Database, isOneOf, Jobs, letOthersIn } from "@repo/module/runtime";
import { wordsOf } from "@repo/search";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { again, changed } from "../refusals.ts";
import { shopOfSite } from "../site.ts";
import { takeVariants } from "./variants.ts";

/** What a product can be found by, in one column. */
export const termOf = {
  /** Every product has it, so that all of them are in the order of their time. */
  all: "all",
  category: (id: string) => `c:${id}`,
  word: (word: string) => `w:${word}`,
};

const atOnce = 50;

/** Writes down what the products are found by that were published since the last time. */
export const termsJob = call("shop.write_terms", { input: {}, output: Schema.Void });

/** Puts every product that changes on the list, and takes its variants, in the transaction of the change. */
export const followProducts = Effect.fnUntraced(function* ({
  entries,
}: {
  readonly entries: readonly EntryName[];
}) {
  if (!(yield* Call).release.definition.shop) return;
  const products = entries.flatMap(({ collection, id }) =>
    collection === productsCollection ? [id] : [],
  );
  if (!products.length) return;
  const { sql, batch } = yield* Database;
  const shown = yield* ask(published, "items", {
    collection: productsCollection,
    list: "variants",
    ids: products,
    fields: Object.keys(variantFacts),
  });
  const listed = JSON.stringify(shown);
  const taking = yield* takeVariants(
    sql`SELECT value ->> 'entry' AS product, value ->> 'item' AS variant
      FROM json_each(${listed})`,
  );
  yield* Effect.catchTag(batch(taking), "RuleBroken", orRefuse);
  const variants = shown.map(({ item }) => item);
  yield* sql`UPDATE shop_variants SET on_sale = ${isOneOf(sql, "id", variants)}
    WHERE ${isOneOf(sql, "product", products)}`;
  // One that isn't on sale any more keeps what it had, for the orders that have it.
  yield* sql`UPDATE shop_variants AS v SET barcode = n.value -> 'values' ->> 'barcode',
      grams = n.value -> 'values' ->> 'grams', hs_code = n.value -> 'values' ->> 'hsCode',
      tax_class = n.value -> 'values' ->> 'taxClass'
    FROM json_each(${listed}) n WHERE v.id = n.value ->> 'item'`;
  yield* sql`INSERT OR REPLACE INTO shop_changed (product)
    SELECT value FROM json_each(${JSON.stringify(products)})`;
  yield* yield* (yield* Jobs).save(termsJob, {}, { key: "changes" });
});

const Found = Schema.Struct({
  id: Schema.String,
  publishedAt: WireDate,
  categoryIds: Schema.NullOr(Schema.Array(Schema.String)),
});
const readFound = Schema.decodeUnknownEffect(Found);

/** The short texts that say what something is: its title, and the site's own, such as an author. */
const shortTexts = (own: Fields) => [
  "title",
  ...Object.entries(own).flatMap(([name, field]) =>
    field.kind === "text" && !field.multiline && !field.private ? [name] : [],
  ),
];

const describe = Effect.fnUntraced(function* (row: Row, language: string) {
  const { fields } = yield* shopOfSite;
  const { id, publishedAt, categoryIds } = yield* Effect.orDie(readFound(row));
  const words = shortTexts(fields).flatMap((name) => wordsOf(textOf(row[name]), language));
  const terms = new Set([
    termOf.all,
    ...words.map(termOf.word),
    ...(categoryIds ?? []).map(termOf.category),
  ]);
  const time = Date.parse(publishedAt.$date);
  return [...terms].map((term) => [language, term, time, id] as const);
});

export const writeTerms = Effect.fn("shop.writeTerms")(function* () {
  while (yield* again(writeSome)) yield* letOthersIn;
});

/** A value of a statement can have a few MB at most. */
const listedAtOnce = 10_000;

/** Puts every product on the list if a release finds them by other texts, or by none. */
export const renewTerms = Effect.fnUntraced(function* ({ shop, languages }: SiteDefinition) {
  const { sql, batch } = yield* Database;
  const own = shortTexts(shop?.fields ?? {}).flatMap((name) => {
    const field = shop?.fields[name];
    return field ? [keyOf(name, field)] : [];
  });
  const madeFor = JSON.stringify(shop ? [languages, own] : null);
  const [made] = yield* sql<{ what: string }>`SELECT what FROM shop_terms_made_for`;
  if (made?.what === madeFor) return;
  const products = shop ? yield* ask(published, "ids", { collection: productsCollection }) : [];
  const renewed = shop
    ? [
        ...Arr.chunksOf(products, listedAtOnce).map(
          (some) => sql`INSERT OR REPLACE INTO shop_changed (product)
            SELECT value FROM json_each(${JSON.stringify(some)})`,
        ),
        yield* (yield* Jobs).save(termsJob, {}, { key: "changes" }),
      ]
    : [sql`DELETE FROM shop_terms`];
  yield* batch([
    ...renewed,
    sql`DELETE FROM shop_terms_made_for`,
    sql`INSERT INTO shop_terms_made_for VALUES (${madeFor})`,
  ]);
});

/** Whether there may be more. */
const writeSome = Effect.gen(function* () {
  const { sql, batch, guard } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const waiting = yield* sql<{ number: number; product: string }>`
    SELECT number, product FROM shop_changed ORDER BY number LIMIT ${atOnce}`;
  if (!waiting.length) return false;
  const products = waiting.map(({ product }) => product);
  const found = yield* Effect.forEach(languages, (language) =>
    Effect.flatMap(
      ask(published, "read", { collection: productsCollection, ids: products, language }),
      (rows) => Effect.forEach(Object.values(rows), (row) => describe(row, language)),
    ),
  );
  const numbers = JSON.stringify(waiting.map(({ number }) => number));
  yield* batch([
    // One that changed since it was read has another number now.
    guard(
      changed,
      sql`SELECT 1 FROM json_each(${numbers})
        WHERE value NOT IN (SELECT number FROM shop_changed)`,
    ),
    sql`DELETE FROM shop_terms WHERE product IN
      (SELECT value FROM json_each(${JSON.stringify(products)}))`,
    sql`INSERT INTO shop_terms (language, term, published_at, product)
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3
      FROM json_each(${JSON.stringify(found.flat(2))})`,
    sql`DELETE FROM shop_changed WHERE number IN (SELECT value FROM json_each(${numbers}))`,
  ]);
  return waiting.length === atOnce;
});
