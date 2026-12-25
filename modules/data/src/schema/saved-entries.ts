import type { FieldDefinition, Fields, SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { Database, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { needsValue } from "../values/scalars.ts";
import type { SiteCollections } from "./collections.ts";
import { isContent, keyOf, type Collection } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

/** Counts the entries that stand in the way of a definition. */
interface Obstacle {
  readonly count: string;
  readonly explain: (entries: string) => string;
}

const encodeSite = Schema.encodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/**
 * Refuses a definition that promises something about saved entries that isn't true. A collection
 * that a stored release has word for word keeps its values: going back to it is how somebody repairs
 * a site, and that can't wait for old entries to be corrected.
 */
export const refuseBrokenPromises = Effect.fnUntraced(function* (
  site: SiteDefinition,
  collections: SiteCollections,
) {
  const { sql, batch } = yield* Database;
  const text = yield* Effect.orDie(encodeSite(site));
  const known = yield* sql<{ name: string }>`
    SELECT mine.key AS name FROM json_each(${text}, '$.collections') mine WHERE EXISTS (
      SELECT 1 FROM pakshi_releases, json_each(pakshi_releases.definition, '$.collections') theirs
      WHERE theirs.key = mine.key AND theirs.value = mine.value)`;
  const settled = new Set(known.map(({ name }) => name));
  const obstacles = [...collections.values()].flatMap((collection) => [
    ...missingLanguage(collection, site),
    ...(settled.has(collection.name)
      ? []
      : [...missingValues(collection), ...sharedValues(collection)]),
  ]);
  const counts = yield* batch(
    obstacles.map(({ count }) => sql.unsafe<{ entries: number }>(`SELECT ${count} AS entries`)),
  );
  const problems = obstacles.flatMap(({ explain }, index) => {
    const entries = counts[index]?.[0]?.entries ?? 0;
    return entries ? [explain(entries === 1 ? "1 entry" : `${entries} entries`)] : [];
  });
  if (problems.length) return yield* new Refusal({ code: "invalid", message: problems.join("\n") });
});

const savedIn = ({ table, definition }: Collection) =>
  isContent(definition)
    ? { from: `${identifier(table)} e`, where: "1" }
    : { from: `${identifier(table)} e`, where: "e.deleted_at IS NULL" };

function missingLanguage(collection: Collection, { languages }: SiteDefinition): Obstacle[] {
  if (!isContent(collection.definition)) return [];
  const { from } = savedIn(collection);
  const wanted = languages.map(literal).join(", ");
  return [
    {
      count: `(SELECT count(DISTINCT id) FROM ${from} WHERE NOT EXISTS
        (SELECT 1 FROM ${from} WHERE e.language IN (${wanted})))`,
      explain: (entries) =>
        `${entries} of ${collection.name} would disappear, because none is published in ${languages.join(" or ")}. Keep the language in which they are published in languages.`,
    },
  ];
}

function missingValues(collection: Collection): Obstacle[] {
  const { name, definition } = collection;
  const { from, where } = savedIn(collection);
  const missing = (path: string, field: FieldDefinition, source: string, tests: string[]) => ({
    count: `(SELECT count(DISTINCT e.id) FROM ${source} WHERE ${allOf([where, ...tests])})`,
    explain: (entries: string) =>
      `${name}.${path} is required, but ${entries} of ${name} ${entries === "1 entry" ? "has" : "have"} no value for it. ${fixFor(field)}`,
  });

  /** Looks into the items of a list, which are JSON. */
  const inside = (fields: Fields, path: string, source: string, item: string, tests: string[]) =>
    Object.entries(fields).flatMap(([key, field]): Obstacle[] => {
      const stored = literal(`$."${keyOf(key, field)}"`);
      const place = `${path}.${key}`;
      return [
        ...(needsValue(field)
          ? [missing(place, field, source, [...tests, `${item} ->> ${stored} IS NULL`])]
          : []),
        ...itemsOf(field, place, `${source}, json_each(${item}, ${stored})`, tests),
      ];
    });
  const itemsOf = (
    field: FieldDefinition,
    path: string,
    source: string,
    tests: string[],
  ): Obstacle[] => {
    const depth = path.split(".").length;
    const from = `${source} i${depth}`;
    const item = `i${depth}.value`;
    if (field.kind === "list") return inside(field.fields, path, from, item, tests);
    if (field.kind !== "blocks") return [];
    return Object.entries(field.types).flatMap(([type, fields]) =>
      inside(fields, `${path}.${type}`, from, item, [
        ...tests,
        `${item} ->> '$.type' = ${literal(type)}`,
      ]),
    );
  };

  return [...collection.fields.values()].flatMap(({ name: field, field: options, key }) => [
    ...(needsValue(options) && !definition.showIf?.[field]
      ? [missing(field, options, from, [`${valueOf(collection, field, "e")} IS NULL`])]
      : []),
    ...itemsOf(options, field, `${from}, json_each(e.more, ${literal(`$."${key}"`)})`, []),
  ]);
}

const fixFor = ({ kind }: FieldDefinition) =>
  kind === "text" || kind === "number" || kind === "select"
    ? "Give it a default, or make it optional: true."
    : "Make it optional: true, at least until every entry has one.";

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
