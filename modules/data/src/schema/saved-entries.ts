import type { FieldDefinition, SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { adviceForMissing, isNothingInSql, keyOf, needsValue } from "@repo/fields";
import { Database, Refusal, releasesThatWereLive, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import type { SiteCollections } from "./collections.ts";
import { contentsIn, type Objects } from "./contents.ts";
import { isContent, type Collection } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

/** Counts the entries that stand in the way of a definition. */
interface Obstacle {
  readonly count: string;
  readonly explain: (entries: string) => string;
}

const encodeSite = Schema.encodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

const readNames = rowsOf(Schema.Struct({ name: Schema.String }));
const readCount = rowsOf(Schema.Struct({ entries: Schema.Int }));

/**
 * Refuses a definition that promises something about saved entries that isn't true. A collection
 * that a release had word for word while visitors saw it keeps its values: going back to it is how
 * somebody repairs a site, and that can't wait for old entries to be corrected.
 */
export const refuseBrokenPromises = Effect.fnUntraced(function* (
  site: SiteDefinition,
  collections: SiteCollections,
) {
  const { sql } = yield* Database;
  const text = yield* Effect.orDie(encodeSite(site));
  const known = yield* readNames(sql`
    SELECT mine.key AS name FROM json_each(${text}, '$.collections') mine WHERE EXISTS (
      SELECT 1 FROM ${sql.literal(releasesThatWereLive)} earlier,
        json_each(earlier.definition, '$.collections') theirs
      WHERE theirs.key = mine.key AND theirs.value = mine.value)`);
  const settled = new Set(known.map(({ name }) => name));
  const obstacles = [...collections.values()].flatMap((collection) => [
    ...missingLanguage(collection, site),
    ...(settled.has(collection.name)
      ? []
      : [...missingValues(collection), ...sharedValues(collection)]),
  ]);
  const problems = yield* Effect.forEach(
    obstacles,
    Effect.fnUntraced(function* ({ count, explain }) {
      const [counted] = yield* readCount(sql.unsafe(`SELECT ${count} AS entries`));
      const entries = counted?.entries ?? 0;
      return entries ? [explain(entries === 1 ? "1 entry" : `${entries} entries`)] : [];
    }),
  );
  const message = problems.flat().join("\n");
  if (message) return yield* new Refusal({ code: "invalid", message });
});

const savedIn = ({ table, definition }: Collection) =>
  isContent(definition)
    ? { from: `${identifier(table)} e`, where: "1" }
    : { from: `${identifier(table)} e`, where: "e.deleted_at IS NULL" };

function missingLanguage(collection: Collection, { languages }: SiteDefinition): Obstacle[] {
  if (!isContent(collection.definition)) return [];
  const table = identifier(collection.table);
  const wanted = languages.map(literal).join(", ");
  return [
    {
      count: `(SELECT count(DISTINCT e.id) FROM ${table} e WHERE NOT EXISTS
        (SELECT 1 FROM ${table} other WHERE other.id = e.id AND other.language IN (${wanted})))`,
      explain: (entries) =>
        `${entries} of ${collection.name} would disappear, because there is nothing of ${entries === "1 entry" ? "it" : "them"} in ${languages.join(" or ")}. Keep the language in which they are published in languages.`,
    },
  ];
}

function missingValues(collection: Collection): Obstacle[] {
  const { name, definition } = collection;
  const { from, where } = savedIn(collection);
  const missing = (path: string, field: FieldDefinition, source: string, tests: string[]) => ({
    count: `(SELECT count(DISTINCT e.id) FROM ${source} WHERE ${allOf([where, ...tests])})`,
    explain: (entries: string) =>
      `${name}.${path} is required, but ${entries} of ${name} ${entries === "1 entry" ? "has" : "have"} no value for it. ${adviceForMissing(field)}`,
  });

  /** Looks into what is inside a list or a text, which is JSON. */
  const inside = (field: FieldDefinition, path: string, objects: Objects, key: string) =>
    contentsIn(field, objects, key).flatMap(({ type, fields, objects: inner }): Obstacle[] =>
      Object.entries(fields).flatMap(([name, own]) => {
        const place = [path, ...(type === null ? [] : [type]), name].join(".");
        const stored = keyOf(name, own);
        const value = `(${inner.item} ->> ${literal(`$."${stored}"`)})`;
        return [
          ...(needsValue(own)
            ? [missing(place, own, inner.source, [...inner.tests, isNothingInSql(own, value)])]
            : []),
          ...inside(own, place, inner, stored),
        ];
      }),
    );

  const saved: Objects = { source: from, item: "e.more", tests: [], depth: 0 };
  return [...collection.fields.values()].flatMap(({ name: field, field: options, key }) => [
    ...(needsValue(options) && !definition.showIf?.[field]
      ? [missing(field, options, from, [isNothingInSql(options, valueOf(collection, field, "e"))])]
      : []),
    ...inside(options, field, saved, key),
  ]);
}

/** `get` and `upsert` find one record by a `unique` rule, so there can't be two already. */
function sharedValues(collection: Collection): Obstacle[] {
  const { name, definition } = collection;
  const { from, where } = savedIn(collection);
  return (definition.unique ?? []).map((names) => {
    const values = names.map((field) => valueOf(collection, field, "e"));
    return {
      count: `(SELECT coalesce(sum(n), 0) FROM (SELECT count(*) AS n FROM ${from}
        WHERE ${allOf([where, ...values.map((value) => `${value} IS NOT NULL`)])}
        GROUP BY ${values.join(", ")} HAVING n > 1))`,
      explain: (entries) =>
        `${name} can't have unique: ${JSON.stringify(names)}, because ${entries} share the same ${names.join(" and ")} with another. Change or delete those first, or leave the rule out.`,
    };
  });
}
