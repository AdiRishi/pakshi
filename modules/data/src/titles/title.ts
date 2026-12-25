import type { Json } from "@repo/definition";
import { Call, Database } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { draftsOf } from "../publishing/summary.ts";
import type { SiteCollections } from "../schema/collections.ts";
import { columnTypeOf, holdsMany, isContent, type Collection } from "../schema/layout.ts";
import { asText } from "../values/as-text.ts";
import type { Reference } from "./references.ts";

/** The field that names an entry best: its first short text, or else whatever comes first. */
export function titleField({ fields }: Collection) {
  const known = [...fields.values()].filter(
    ({ field }) =>
      columnTypeOf(field) !== null &&
      !holdsMany(field) &&
      !["reference", "privateLink", "slug", "boolean"].includes(field.kind),
  );
  return (
    known.find(({ field }) => field.kind === "text" && !field.multiline && !field.format) ??
    known.find(({ field }) => field.kind === "text" && !field.multiline) ??
    known[0]
  );
}

/** Selects what `titleFrom` reads. `alias` is a row of the collection. */
export function titleColumn(collection: Collection, alias: string) {
  const field = titleField(collection);
  return field ? valueOf(collection, field.name, alias) : "NULL";
}

/** Turns a value of that column into words. */
export const titleFrom = (collection: Collection, value: Json, timeZone: string) => {
  const field = titleField(collection)?.field;
  return field ? asText(field, value, { timeZone, nameOf: () => undefined }) : "";
};

/** What to read titles from: the drafts of content, because staff know an entry by those. */
export const titleSource = (collection: Collection, language: string) =>
  isContent(collection.definition) ? draftsOf(collection, language) : collection;

/** The titles of what some references point at. Something that was deleted has none. */
export const titlesOf = Effect.fnUntraced(function* (
  collections: SiteCollections,
  references: readonly Reference[],
  language: string,
) {
  const { batch, sql } = yield* Database;
  const { timeZone } = (yield* Call).release.definition;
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
      title: titleFrom(collection, title, timeZone),
    })),
  );
});
