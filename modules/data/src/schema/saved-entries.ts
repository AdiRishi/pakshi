import type { FieldDefinition, Fields, SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import { adviceForMissing, isNothingInSql, keyOf, needsValue } from "@repo/fields";
import { Database, Refusal, releasesThatWereLive } from "@repo/kernel";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import type { SiteCollections } from "./collections.ts";
import { isContent, type Collection } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

/** Counts the entries that stand in the way of a definition. */
interface Obstacle {
  readonly count: string;
  readonly explain: (entries: string) => string;
}

const encodeSite = Schema.encodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

/**
 * Refuses a definition that promises something about saved entries that isn't true. A collection
 * that a release had word for word while visitors saw it keeps its values: going back to it is how
 * somebody repairs a site, and that can't wait for old entries to be corrected.
 */
export const refuseBrokenPromises = Effect.fnUntraced(function* (
  site: SiteDefinition,
  collections: SiteCollections,
) {
  const { sql, batch } = yield* Database;
  const text = yield* Effect.orDie(encodeSite(site));
  const known = yield* sql<{ name: string }>`
    SELECT mine.key AS name FROM json_each(${text}, '$.collections') mine WHERE EXISTS (
      SELECT 1 FROM ${sql.literal(releasesThatWereLive)} earlier,
        json_each(earlier.definition, '$.collections') theirs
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

  /** Looks into an item of a list or a block, which is JSON. */
  const inside = (fields: Fields, path: string, source: string, item: string, tests: string[]) =>
    Object.entries(fields).flatMap(([key, field]): Obstacle[] => {
      const stored = literal(`$."${keyOf(key, field)}"`);
      const place = `${path}.${key}`;
      return [
        ...(needsValue(field)
          ? [
              missing(place, field, source, [
                ...tests,
                isNothingInSql(field, `(${item} ->> ${stored})`),
              ]),
            ]
          : []),
        ...itemsOf(field, place, source, [item, stored], tests),
      ];
    });
  const itemsOf = (
    field: FieldDefinition,
    path: string,
    source: string,
    /** Some JSON, and the path of this field in it. */
    [json, stored]: readonly [string, string],
    tests: string[],
  ): Obstacle[] => {
    const row = `i${path.split(".").length}`;
    const items = `${source}, json_each(${json}, ${stored}) ${row}`;
    switch (field.kind) {
      case "list":
        // SQLite gives one row without a value for a list that is `null`.
        return inside(field.fields, path, items, `${row}.value`, [
          ...tests,
          `${row}.value IS NOT NULL`,
        ]);
      case "blocks":
        return Object.entries(field.types).flatMap(([type, fields]) =>
          inside(fields, `${path}.${type}`, items, `${row}.value`, [
            ...tests,
            `${row}.value ->> '$.type' = ${literal(type)}`,
          ]),
        );
      case "richText": {
        // A block can be anywhere in the document, such as in a quote.
        const nodes = `${source}, json_tree(${json}, ${stored}) ${row}`;
        const attribute = (name: string) => `${json} -> (${row}.path || '.attrs.${name}')`;
        return Object.entries(field.blocks ?? {}).flatMap(([block, fields]) =>
          inside(fields, `${path}.${block}`, nodes, `(${attribute("values")})`, [
            ...tests,
            `${row}.key = 'type' AND ${row}.atom = 'block'`,
            `${attribute("block")} = ${literal(JSON.stringify(block))}`,
          ]),
        );
      }
      default:
        return [];
    }
  };

  return [...collection.fields.values()].flatMap(({ name: field, field: options, key }) => [
    ...(needsValue(options) && !definition.showIf?.[field]
      ? [missing(field, options, from, [isNothingInSql(options, valueOf(collection, field, "e"))])]
      : []),
    ...itemsOf(options, field, from, ["e.more", literal(`$."${key}"`)], []),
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
