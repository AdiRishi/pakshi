import { fieldsIn, type FieldDefinition, type SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import {
  adviceForMissing,
  isNothingInSql,
  keyOf,
  shapeProblems,
  needsValue,
  refuseProblems,
  textOf,
} from "@repo/fields";
import { Call, Database, Refusal, releasesThatWereLive, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { readSaved, storedIn, valuesIn } from "../reading/rows.ts";
import { Collections, type LiveLayout, type SiteCollections } from "./collections.ts";
import { contentsIn, type Objects } from "./contents.ts";
import { isEmail, refuseSharedEmails } from "./emails.ts";
import { fieldsOf, isContent, type Collection } from "./layout.ts";
import { allOf, identifier, literal } from "./text.ts";

/** Counts the entries that stand in the way of a definition. */
interface Obstacle {
  readonly count: string;
  readonly explain: (entries: string) => string;
}

const encodeSite = Schema.encodeEffect(Schema.fromJsonString(SiteDefinitionSchema));

const readNames = rowsOf(Schema.Struct({ name: Schema.String, live: Schema.Int }));
const readCount = rowsOf(Schema.Struct({ entries: Schema.Int }));

// A previous release can still help repair missing fields. Its old keys may now match several records.
export const refuseBrokenPromises = Effect.fnUntraced(function* (
  site: SiteDefinition,
  collections: SiteCollections,
) {
  const { sql } = yield* Database;
  const text = yield* Effect.orDie(encodeSite(site));
  const known = yield* readNames(sql`
    WITH live AS (SELECT number FROM ${sql.literal(releasesThatWereLive)}
      ORDER BY live_at DESC, number DESC LIMIT 1)
    SELECT mine.key AS name, max(earlier.number = (SELECT number FROM live)) AS live
    FROM ${sql.literal(releasesThatWereLive)} earlier,
      json_each(earlier.definition, '$.collections') theirs,
      json_each(${text}, '$.collections') mine
    WHERE theirs.key = mine.key AND theirs.value = mine.value GROUP BY mine.key`);
  const settled = new Map(known.map(({ name, live }) => [name, live]));
  const changed = new Map([...collections].filter(([name]) => !settled.get(name)));
  yield* refuseSharedEmails(changed);
  yield* refuseObstacles([
    ...[...collections.values()].flatMap((collection) => [
      ...missingLanguage(collection, site),
      ...(settled.has(collection.name) ? [] : missingValues(collection)),
    ]),
    ...[...changed.values()].flatMap((collection) => sharedValues(collection)),
  ]);
});

const checkRows = Effect.fnUntraced(function* (
  collection: Collection,
  live: LiveLayout | undefined,
  ids?: readonly string[],
) {
  const { sql } = yield* Database;
  const { name, table, definition } = collection;
  const wanted = ids
    ? sql`SELECT value AS id FROM json_each(${JSON.stringify(ids)})`
    : sql`SELECT DISTINCT id FROM pakshi_touched WHERE collection = ${name} AND change = 'saved'`;
  const content = isContent(definition);
  const rows = yield* readSaved(sql`SELECT e.* FROM (${wanted}) t
    CROSS JOIN ${sql(table)} e ON e.id = t.id
    WHERE ${sql.literal(content ? "1" : "e.deleted_at IS NULL")}`);
  const fields = fieldsOf(definition);
  if (!content) {
    for (const row of rows)
      yield* refuseProblems(name, shapeProblems(fields, valuesIn(collection, row)));
    return;
  }
  const languages = live?.languages ?? (yield* Call).release.definition.languages;
  for (const translations of Map.groupBy(rows, (row) => row.id).values()) {
    const visible = translations.filter((row) => languages.includes(textOf(row.language)));
    if (!visible.length)
      return yield* new Refusal({
        code: "invalid",
        collection: name,
        message: `This entry of ${name} would disappear from the live site.`,
        fix: `Publish it in ${languages.join(" or ")} or unpublish it in all languages.`,
      });
    for (const row of visible) {
      const language = textOf(row.language);
      const problems = shapeProblems(fieldsIn(fields, language), storedIn(collection, row));
      yield* refuseProblems(
        name,
        problems.map((problem) => ({ ...problem, language })),
      );
    }
  }
});

/** Approval copies only the fields the reviewer saw. The latest record can have more. */
export const checkApproved = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
) {
  const live = yield* Collections.liveForWrite;
  const target = live ? live.collections.get(collection.name) : collection;
  if (target?.approved) yield* checkRows(target.approved, live, ids);
});

/** A shared edit can change translations outside the publication request. */
export const checkPublished = Effect.fnUntraced(function* (
  writer: Collection,
  ids?: readonly string[],
) {
  const live = yield* Collections.liveForWrite;
  const collection = live ? live.collections.get(writer.name) : writer;
  if (collection?.table !== writer.table) return;
  yield* checkRows(collection, live, ids);
});

/** Restores and kept holds can predate even the release that makes them visible. */
export const checkTouched = Effect.fnUntraced(function* (
  saved: readonly Collection[],
  recheck: readonly Collection[],
) {
  if (!saved.length && !recheck.length) return;
  const live = yield* Collections.liveForWrite;
  for (const writer of new Set(live ? [...saved, ...recheck] : recheck)) {
    const collection = live ? live.collections.get(writer.name) : writer;
    if (collection?.table !== writer.table) continue;
    yield* checkRows(collection, live);
    if (writer.approved && collection.approved) yield* checkRows(collection.approved, live);
  }
});

// Writes can arrive after preparation. A rollback can skip preparation altogether.
export const checkReleaseData = Effect.fnUntraced(
  function* (site: SiteDefinition, before: SiteDefinition | undefined) {
    const collections = yield* Collections.all;
    const removesLanguage = before?.languages.some(
      (language) => !site.languages.includes(language),
    );
    yield* refuseObstacles(
      [...collections.values()].flatMap((collection) => [
        ...(removesLanguage ? missingLanguage(collection, site) : []),
        ...sharedValues(collection, before?.collections[collection.name]),
      ]),
    );
  },
  Effect.catchTag("SqlError", Effect.die),
);

const refuseObstacles = Effect.fnUntraced(function* (obstacles: readonly Obstacle[]) {
  const { sql } = yield* Database;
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
function sharedValues(collection: Collection, prior?: Collection["definition"]): Obstacle[] {
  const { name, definition } = collection;
  const { from, where } = savedIn(collection);
  return (definition.unique ?? []).flatMap((names) => {
    if (
      prior?.made === definition.made &&
      prior.unique?.some((rule) => Equal.equals(rule, names)) &&
      Equal.equals(prior.showIf, definition.showIf) &&
      names.every((field) => Equal.equals(prior.fields[field], definition.fields[field]))
    )
      return [];
    const values = names.map((field) => {
      const value = valueOf(collection, field, "e");
      return isEmail(definition.fields[field]) ? `lower(${value})` : value;
    });
    return {
      count: `(SELECT coalesce(sum(n), 0) FROM (SELECT count(*) AS n FROM ${from}
        WHERE ${allOf([where, ...values.map((value) => `${value} IS NOT NULL`)])}
        GROUP BY ${values.join(", ")} HAVING n > 1))`,
      explain: (entries) =>
        `${name} can't have unique: ${JSON.stringify(names)}, because ${entries} share the same ${names.join(" and ")} with another. Give those records distinct values by ID first, or leave the rule out.`,
    };
  });
}
