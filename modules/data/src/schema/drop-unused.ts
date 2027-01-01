import { day } from "@repo/definition/time";
import { foldedIn } from "@repo/fields";
import { Database, isOneOf, rowsOf, storedDefinitions, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { eachForItself } from "../each-for-itself.ts";
import { openCollections, readPlaces } from "./collections.ts";
import { dropCopies, withoutKeys } from "./drop-copies.ts";
import { dropNested } from "./drop-nested.ts";
import { indexesOf } from "./indexes.ts";
import { collectionOf, tablesOf } from "./layout.ts";
import { membershipWatches, retireMembership } from "./membership.ts";
import { isNestedKey, type NestedPath, readPath, storageKeys, topLevel } from "./paths.ts";
import { identifier } from "./text.ts";

/** A release is prepared a few minutes before it is stored, and must find its columns then. */
const keepAfterPrepare = day;

const Place = Schema.Struct({
  table_name: Schema.String,
  key: Schema.String,
  place: Schema.Literals(["column", "more"]),
});
type Place = typeof Place.Type;
const readOld = rowsOf(Place);
const readTables = rowsOf(Schema.Struct({ name: Schema.String }));
const readKeys = rowsOf(Schema.Struct({ key: Schema.String }));
const readIndexes = rowsOf(Schema.Struct({ name: Schema.String, table_name: Schema.String }));

/**
 * Removes the columns and indexes that no stored release uses, with every copy of the values in
 * them. Until then every release that is still stored finds what it saved.
 */
export const dropUnused = Effect.fn("data.dropUnused")(function* () {
  const { sql } = yield* Database;
  const places = yield* readPlaces;
  const watched = new Set<string>();
  const usedKeys = new Set<string>();
  const usedIndexes = new Set<string>();
  const usedTables = new Set<string>();
  for (const definition of yield* storedDefinitions) {
    const collections = openCollections(
      definition,
      (table, key) => places.get(`${table} ${key}`) ?? "nowhere",
    );
    for (const key of membershipWatches(collections.values()).keys()) watched.add(key);
    for (const collection of tablesOf(collections.values())) {
      usedTables.add(collection.table);
      for (const [table, key] of storageKeys(collection)) usedKeys.add(`${table} ${key}`);
      for (const { name } of indexesOf(collection)) usedIndexes.add(name);
    }
  }

  const before = (yield* Clock.currentTimeMillis) - keepAfterPrepare;
  yield* transaction(retireMembership(watched, before));
  const old = yield* readOld(sql`SELECT table_name, key, place FROM pakshi_columns
    WHERE wanted_at < ${before}`);
  const approved = yield* readTables(sql`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name GLOB 'approved_*' AND name NOT IN (
      SELECT table_name FROM pakshi_columns WHERE wanted_at >= ${before})`);
  const whole = approved.flatMap(({ name }) => (usedTables.has(name) ? [] : [name]));
  yield* eachForItself(whole.map((table) => transaction(dropApproved(table))));
  const unused = old.filter(
    ({ table_name, key }) => !usedKeys.has(`${table_name} ${key}`) && !whole.includes(table_name),
  );
  const indexes = yield* readIndexes(sql`SELECT name, tbl_name AS table_name FROM sqlite_schema
    WHERE type = 'index' AND sql IS NOT NULL
      AND tbl_name IN (SELECT table_name FROM pakshi_columns)`);

  const tables = new Set([...indexes, ...unused].map(({ table_name }) => table_name));
  yield* eachForItself(
    [...tables].map((table) => {
      const fields = unused.filter(({ table_name }) => table_name === table);
      const isWanted = (name: string) =>
        usedIndexes.has(name) && !fields.some(({ key }) => name.includes(identifier(key)));
      const others = indexes.filter(
        ({ name, table_name }) => table_name === table && !isWanted(name),
      );
      return transaction(
        dropFrom(
          table,
          others.map(({ name }) => name),
          fields,
        ),
      );
    }),
  );
});

/** Nobody approves these records any more. The records themselves stay as they are, with their files. */
const dropApproved = Effect.fnUntraced(function* (table: string) {
  const { sql } = yield* Database;
  const { name } = collectionOf(table);
  const keys = yield* readKeys(
    sql`SELECT key FROM pakshi_columns WHERE table_name = ${table} AND ${sql.literal(topLevel)}`,
  );
  yield* Effect.all(
    yield* dropCopies(
      table,
      keys.map(({ key }) => key),
    ),
    { discard: true },
  );
  yield* sql`DELETE FROM pakshi_moderated WHERE collection = ${name}`;
  yield* sql`DELETE FROM pakshi_columns WHERE table_name = ${table}`;
  yield* sql`DROP TABLE IF EXISTS ${sql(foldedIn(table))}`;
  yield* sql`DROP TABLE ${sql(table)}`;
});

const dropFrom = Effect.fnUntraced(function* (
  table: string,
  indexes: readonly string[],
  fields: readonly Place[],
) {
  const { sql } = yield* Database;
  const nested: NestedPath[] = [];
  const roots: Place[] = [];
  for (const field of fields) {
    if (isNestedKey(field.key)) nested.push(readPath(field.key));
    else roots.push(field);
  }
  const keysIn = (wanted: Place["place"]) =>
    roots.flatMap(({ key, place }) => (place === wanted ? [key] : []));
  const keys = roots.map(({ key }) => key);
  const inMore = keysIn("more");
  // SQLite refuses to drop a column that an index or a trigger uses.
  for (const name of indexes) yield* sql`DROP INDEX IF EXISTS ${sql.literal(identifier(name))}`;
  for (const key of keys) yield* sql`DROP TRIGGER IF EXISTS ${sql(`${table} ${key}`)}`;
  for (const key of keysIn("column"))
    yield* sql.unsafe(`ALTER TABLE ${identifier(table)} DROP COLUMN ${identifier(key)}`);
  if (inMore.length)
    yield* sql`UPDATE ${sql(table)} SET more = json_patch(more, ${withoutKeys(inMore)})`;
  if (keys.length)
    yield* sql`UPDATE ${sql(table)} SET folded = json_patch(folded, ${withoutKeys(keys)})`;
  const parents = yield* dropNested(
    table,
    nested.filter(([key]) => !keys.includes(key)),
  );
  if (keys.length || parents.length)
    yield* Effect.all(yield* dropCopies(table, keys, parents), { discard: true });
  yield* sql`DELETE FROM pakshi_columns WHERE table_name = ${table} AND ${isOneOf(
    sql,
    "key",
    fields.map(({ key }) => key),
  )}`;
});
