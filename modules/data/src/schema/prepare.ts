import type { SiteDefinition } from "@repo/definition";
import { checkDefinition } from "@repo/definition/check";
import { Database, Refusal, RuleBroken } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { readWhere } from "../conditions/tests.ts";
import { openCollections, readPlaces, type SiteCollections } from "./collections.ts";
import { indexesOf } from "./indexes.ts";
import {
  assignment,
  columnTypeOf,
  isContent,
  maxColumns,
  storedValue,
  tableColumns,
  type Collection,
  type StoredField,
} from "./layout.ts";
import { refuseBrokenPromises } from "./saved-entries.ts";
import { identifier } from "./text.ts";

/**
 * Makes the database fit a new release, while the live one goes on. It only adds. What can't work
 * is refused before anything changes.
 */
export const prepare = Effect.fn("data.prepare")(
  function* (next: SiteDefinition) {
    const problems = checkDefinition(next);
    if (problems.length)
      return yield* new Refusal({ code: "invalid", message: problems.join("\n") });
    yield* fit(next).pipe(
      // Another one ran at the same time, and its columns are there now.
      Effect.retry({ times: 5, while: (error) => error instanceof RuleBroken }),
    );
  },
  Effect.catchTags({ RuleBroken: Effect.die, SqlError: Effect.die }),
);

const fit = Effect.fnUntraced(function* (next: SiteDefinition) {
  const { sql, batch, guard } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const known = yield* readPlaces;
  const tables = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM sqlite_schema WHERE type = 'table'`).map(
      ({ name }) => name,
    ),
  );

  const current = openCollections(next, (table, key) => known.get(`${table} ${key}`) ?? "nowhere");
  for (const collection of current.values()) yield* checkFilters(collection);
  yield* refuseBrokenPromises(
    next,
    new Map([...current].filter(([, { table }]) => tables.has(table))),
  );

  const added = placesFor(current, known);
  const wanted = openCollections(
    next,
    (table, key) => known.get(`${table} ${key}`) ?? added.get(`${table} ${key}`) ?? "nowhere",
  );
  const keys = [...wanted.values()].flatMap(({ table, fields }) =>
    [...fields.values()]
      .filter(({ field }) => columnTypeOf(field) !== null)
      .map(({ key, place }) => [table, key, place]),
  );
  const list = JSON.stringify(keys);
  const isKnown = ({ table }: Collection, { key }: StoredField) => known.has(`${table} ${key}`);

  yield* batch([
    // First, so that a second one stops at the primary key before it adds the same columns.
    sql`INSERT INTO pakshi_columns (table_name, key, place, wanted_at)
      SELECT value ->> 0, value ->> 1, value ->> 2, ${now} FROM json_each(${JSON.stringify(
        keys.filter(([table, key]) => !known.has(`${table} ${key}`)),
      )})`,
    sql`UPDATE pakshi_columns SET wanted_at = ${now} WHERE (table_name, key) IN
      (SELECT value ->> 0, value ->> 1 FROM json_each(${list}))`,
    guard(
      "a column was removed",
      sql`SELECT 1 FROM json_each(${list}) WHERE NOT EXISTS (SELECT 1 FROM pakshi_columns
        WHERE table_name = value ->> 0 AND key = value ->> 1 AND place = value ->> 2)`,
    ),
    ...[...wanted.values()].flatMap((collection): readonly Statement<object>[] => {
      const { table, fields } = collection;
      const fresh = [...fields.values()].filter((field) => !isKnown(collection, field));
      const columns = fresh.flatMap(({ key, field, place }) =>
        place === "column" ? [`${identifier(key)} ${columnTypeOf(field)}`] : [],
      );
      const make = tables.has(table)
        ? columns.map((column) => `ALTER TABLE ${identifier(table)} ADD COLUMN ${column}`)
        : [createTable(collection, columns)];
      return [
        ...make,
        ...fresh
          .filter(({ field }) => field.kind === "privateLink")
          .flatMap((field) => fillLinks(collection, field)),
        ...indexesOf(collection).map((index) => index.sql),
      ].map((text) => sql.unsafe<object>(text));
    }),
  ]);
});

/** The types can't see everything that a filter in the definition may get wrong. */
const checkFilters = Effect.fnUntraced(function* (collection: Collection) {
  const { capacity = [], showIf = {} } = collection.definition;
  for (const where of [...capacity.map(({ when = {} }) => when), ...Object.values(showIf)])
    yield* Effect.fromResult(readWhere(collection, where));
});

/** A new value gets a column as long as its table has room. */
function placesFor(collections: SiteCollections, known: ReadonlyMap<string, StoredField["place"]>) {
  const added = new Map<string, "column" | "more">();
  for (const { table, fields, definition } of collections.values()) {
    let columns = tableColumns(definition).length;
    for (const [name, place] of known)
      if (name.startsWith(`${table} `) && place === "column") columns += 1;
    for (const { key, field } of fields.values()) {
      if (columnTypeOf(field) === null || known.has(`${table} ${key}`)) continue;
      added.set(`${table} ${key}`, columns < maxColumns ? "column" : "more");
      columns += 1;
    }
  }
  return added;
}

const createTable = ({ table, definition }: Collection, columns: readonly string[]) => {
  const all = [...tableColumns(definition), ...columns];
  if (isContent(definition)) all.push("PRIMARY KEY (id, language)");
  return `CREATE TABLE IF NOT EXISTS ${identifier(table)} (${all.join(", ")}) STRICT`;
};

/**
 * Gives a private link to the records that are there already, and to those that the live release
 * goes on saving. It doesn't know the field.
 */
function fillLinks({ table }: Collection, link: StoredField) {
  const token = assignment(link, "lower(hex(randomblob(20)))");
  return [
    `UPDATE ${identifier(table)} SET ${token} WHERE ${storedValue(link, identifier(table))} IS NULL`,
    `CREATE TRIGGER ${identifier(`${table} ${link.key}`)} AFTER INSERT ON ${identifier(table)}
      WHEN ${storedValue(link, "NEW")} IS NULL
      BEGIN UPDATE ${identifier(table)} SET ${token} WHERE id = NEW.id; END`,
  ];
}
