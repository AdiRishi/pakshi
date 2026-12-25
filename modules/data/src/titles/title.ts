import { localeFor, type Clock, type Json, type SiteDefinition } from "@repo/definition";
import { asText, holdsMany, isOptional, type Stored } from "@repo/fields";
import { Call, Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { draftsOf } from "../publishing/summary.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { columnTypeOf, isContent, type Collection } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import type { Reference } from "./references.ts";

/**
 * The field that names an entry best: its first short text that everybody has to fill in, or else its
 * first short text, or else whatever comes first.
 */
export function titleField({ fields }: Collection) {
  const known = [...fields.values()].filter(
    ({ field }) =>
      columnTypeOf(field) !== null &&
      !holdsMany(field) &&
      !["reference", "privateLink", "slug", "boolean"].includes(field.kind),
  );
  const texts = known.filter(({ field }) => field.kind === "text" && !field.multiline);
  const plain = texts.filter(({ field }) => field.kind === "text" && !field.format);
  return plain.find(({ field }) => !isOptional(field)) ?? plain[0] ?? texts[0] ?? known[0];
}

/** Selects what `titleFrom` reads. `alias` is a row of the collection. */
export function titleColumn(collection: Collection, alias: string) {
  const field = titleField(collection);
  if (!field) return "NULL";
  const title = valueOf(collection, field.name, alias);
  if (!collection.isDrafts) return title;
  // Staff still know it by its name in another language.
  return `coalesce(${title}, (SELECT value ->> ${literal(`$."${field.key}"`)} AS title
    FROM json_each(${alias}.anywhere) WHERE title IS NOT NULL LIMIT 1))`;
}

/** How a member of staff reads a title that is a date or an amount. */
export const clockOf = (language: string, { languages, timeZone }: SiteDefinition): Clock => ({
  locale: localeFor(language, languages),
  timeZone,
});

/** The same for whoever asks. Without a member of staff, it is the main language of the site. */
export const readersClock = Effect.map(Call, ({ staff, release: { definition } }) =>
  clockOf(staff?.language ?? definition.languages[0], definition),
);

/** Turns a value of that column into words. */
export const titleFrom = (collection: Collection, value: Json, clock: Clock) => {
  const field = titleField(collection)?.field;
  return field ? asText(field, value, { ...clock, nameOf: () => undefined }) : "";
};

/** The same for values that aren't in the database, such as those of a draft. */
export const titleOfValues = (collection: Collection, values: Stored, clock: Clock) => {
  const field = titleField(collection);
  return field ? titleFrom(collection, values[field.key] ?? null, clock) : "";
};

/** What to read titles from: the drafts of content, because staff know an entry by those. */
export const titleSource = (collection: Collection, language: string) =>
  isContent(collection.definition) ? draftsOf(collection, language) : collection;

/**
 * The titles of what some references point at, for whoever asks or for another `reader`. Something
 * that was deleted has none.
 */
export const titlesOf = Effect.fnUntraced(function* (
  collections: SiteCollections,
  references: readonly Reference[],
  language: string,
  reader?: Clock,
) {
  const { batch, sql } = yield* Database;
  const clock = reader ?? (yield* readersClock);
  const wanted = Map.groupBy(references, ({ to }) => to);
  const targets = [...wanted].flatMap(([to, all]) => {
    const collection = collections.get(to);
    return collection ? [{ collection, ids: [...new Set(all.map(({ id }) => id))] }] : [];
  });
  if (!targets.length) return [];
  const found = yield* batch(
    targets.map(({ collection, ids }) => {
      const source = titleSource(collection, language);
      return sql.unsafe<{ id: string; title: string | number | null }>(
        `SELECT e.id, ${titleColumn(source, "e")} AS title FROM ${source.source} e
          WHERE e.id IN (SELECT value FROM json_each(?)) AND e.deleted_at IS NULL`,
        [JSON.stringify(ids)],
      );
    }),
  ).pipe(Effect.catchTag("RuleBroken", Effect.die));
  return targets.flatMap(({ collection }, index) =>
    (found[index] ?? []).map(({ id, title }) => ({
      collection: collection.name,
      id,
      title: titleFrom(collection, title, clock),
    })),
  );
});
