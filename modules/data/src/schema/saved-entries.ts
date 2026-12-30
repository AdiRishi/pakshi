import { fieldsIn, type SiteDefinition } from "@repo/definition";
import { refuseProblems, shapeProblems, textOf } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { valueOf } from "../conditions/sql.ts";
import { readSaved, storedIn, valuesIn } from "../reading/rows.ts";
import {
  Collections,
  openCollections,
  readPlaces,
  type LiveLayout,
  type SiteCollections,
} from "./collections.ts";
import { isEmail, refuseSharedEmails } from "./emails.ts";
import {
  collectionOf,
  fieldsOf,
  isContent,
  tablesOf,
  type Collection,
  type StoredField,
} from "./layout.ts";
import { shapeCheck } from "./shape-checks.ts";
import { allOf, identifier, literal } from "./text.ts";

/** Counts the entries that stand in the way of a definition. */
interface Obstacle {
  readonly count: string;
  readonly explain: (entries: string) => string;
}

const readCount = rowsOf(Schema.Struct({ entries: Schema.Int }));

/** Only the current live definition can vouch for what has been saved since a previous release. */
export function checksFor(
  before: SiteDefinition | undefined,
  site: SiteDefinition,
  collections: SiteCollections,
  known: ReadonlyMap<string, "column" | "more">,
  tables?: ReadonlySet<string>,
) {
  const previous =
    before && openCollections(before, (table, key) => known.get(`${table} ${key}`) ?? "nowhere");
  const prior = new Map(tablesOf(previous?.values() ?? []).map((one) => [one.table, one]));
  const added = site.languages.filter((language) => !before?.languages.includes(language));
  const removed = before?.languages.filter((language) => !site.languages.includes(language)) ?? [];
  const existing = [...collections.values()].filter(({ table }) => !tables || tables.has(table));
  const moved = new Set(
    [...collections.values()].filter(({ table }) => !prior.has(table)).map(({ name }) => name),
  );
  const shapes = tablesOf(existing).flatMap((collection) => {
    const { table } = collection;
    if (tables && !tables.has(table)) return [];
    const old = prior.get(table);
    if (old || !collectionOf(table).isApproved)
      return shapeCheck(collection, old, site.languages, added, moved);
    // Columns added while moderation was off exist only on the latest records.
    const fields = new Map<string, StoredField>();
    for (const [name, stored] of collection.fields) {
      const missing = stored.place === "column" && !known.has(`${table} ${stored.key}`);
      fields.set(name, missing ? { ...stored, place: "nowhere" } : stored);
    }
    return shapeCheck({ ...collection, fields }, old, site.languages, added, moved);
  });
  const unique = new Map<string, Collection>();
  const obstacles = existing.flatMap((collection) => {
    const old = prior.get(collection.table);
    const changed = changedKeys(collection, old);
    if (changed.length)
      unique.set(collection.name, {
        ...collection,
        definition: { ...collection.definition, unique: changed },
      });
    return [
      ...(!old || removed.length ? missingLanguage(collection, site, old && removed) : []),
      ...sharedValues(collection, changed),
    ];
  });
  return { shapes, unique, obstacles };
}

export const refuseBrokenPromises = Effect.fnUntraced(function* ({
  unique,
  obstacles,
}: ReturnType<typeof checksFor>) {
  yield* refuseSharedEmails(unique);
  yield* refuseObstacles(obstacles);
});

export const checkRows = Effect.fnUntraced(function* (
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

// Writes can arrive after preparation. A rollback can skip preparation altogether.
export const checkReleaseData = Effect.fnUntraced(
  function* (site: SiteDefinition, before: SiteDefinition | undefined) {
    const collections = yield* Collections.all;
    const checks = checksFor(before, site, collections, yield* readPlaces);
    yield* refuseObstacles(checks.obstacles);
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

function missingLanguage(
  collection: Collection,
  { languages }: SiteDefinition,
  removed?: readonly string[],
): Obstacle[] {
  if (!isContent(collection.definition)) return [];
  const table = identifier(collection.table);
  const wanted = languages.map(literal).join(", ");
  const lost = removed ? `e.language IN (${removed.map(literal).join(", ")}) AND ` : "";
  return [
    {
      count: `(SELECT count(DISTINCT e.id) FROM ${table} e WHERE ${lost}NOT EXISTS
        (SELECT 1 FROM ${table} other WHERE other.id = e.id AND other.language IN (${wanted})))`,
      explain: (entries) =>
        `${entries} of ${collection.name} would disappear, because there is nothing of ${entries === "1 entry" ? "it" : "them"} in ${languages.join(" or ")}. Keep the language in which they are published in languages.`,
    },
  ];
}

function keyValues(collection: Collection, names: readonly string[]) {
  return names.map((field) => {
    const value = valueOf(collection, field, "e");
    return isEmail(collection.definition.fields[field]) ? `lower(${value})` : value;
  });
}

function changedKeys(collection: Collection, prior?: Collection) {
  const previous = prior?.definition.unique?.map((rule) => keyValues(prior, rule)) ?? [];
  return (collection.definition.unique ?? []).filter((rule) => {
    const proposed = keyValues(collection, rule);
    return !previous.some((values) => Equal.equals(values, proposed));
  });
}

/** `get` and `upsert` find one record by a `unique` rule, so there can't be two already. */
function sharedValues(collection: Collection, rules: readonly (readonly string[])[]): Obstacle[] {
  const { name } = collection;
  const { from, where } = savedIn(collection);
  return rules.map((names) => {
    const values = keyValues(collection, names);
    return {
      count: `(SELECT coalesce(sum(n), 0) FROM (SELECT count(*) AS n FROM ${from}
        WHERE ${allOf([where, ...values.map((value) => `${value} IS NOT NULL`)])}
        GROUP BY ${values.join(", ")} HAVING n > 1))`,
      explain: (entries) =>
        `${name} can't have unique: ${JSON.stringify(names)}, because ${entries} share the same ${names.join(" and ")} with another. Give those records distinct values by ID first, or leave the rule out.`,
    };
  });
}
