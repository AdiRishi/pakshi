import { Database, storedDefinitions } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { eachForItself } from "../each-for-itself.ts";
import { openCollections, readPlaces } from "./collections.ts";
import { dropCopies, withoutKeys } from "./drop-copies.ts";
import { indexesOf } from "./indexes.ts";
import { identifier } from "./text.ts";

/** A release is prepared a few minutes before it is stored, and must find its columns then. */
const keepAfterPrepare = 86_400_000;

interface Place {
  readonly key: string;
  readonly place: "column" | "more";
}

/**
 * Removes the columns and indexes that no stored release uses, with every copy of the values in
 * them. Until then every release that is still stored finds what it saved.
 */
export const dropUnused = Effect.fn("data.dropUnused")(function* () {
  const { sql } = yield* Database;
  const places = yield* readPlaces;
  const usedKeys = new Set<string>();
  const usedIndexes = new Set<string>();
  for (const definition of yield* storedDefinitions) {
    const collections = openCollections(
      definition,
      (table, key) => places.get(`${table} ${key}`) ?? "nowhere",
    );
    for (const collection of collections.values()) {
      for (const { key } of collection.fields.values()) usedKeys.add(`${collection.table} ${key}`);
      for (const { name } of indexesOf(collection)) usedIndexes.add(name);
    }
  }

  const before = (yield* Clock.currentTimeMillis) - keepAfterPrepare;
  const old = yield* sql<Place & { table_name: string }>`
    SELECT table_name, key, place FROM pakshi_columns WHERE wanted_at < ${before}`;
  const unused = old.filter(({ table_name, key }) => !usedKeys.has(`${table_name} ${key}`));
  const indexes = yield* sql<{ name: string; table_name: string }>`
    SELECT name, tbl_name AS table_name FROM sqlite_schema WHERE type = 'index'
      AND sql IS NOT NULL AND tbl_name IN (SELECT table_name FROM pakshi_columns)`;

  const tables = new Set([...indexes, ...unused].map(({ table_name }) => table_name));
  yield* eachForItself(
    [...tables].map((table) => {
      const fields = unused.filter(({ table_name }) => table_name === table);
      const isWanted = (name: string) =>
        usedIndexes.has(name) && !fields.some(({ key }) => name.includes(identifier(key)));
      const others = indexes.filter(
        ({ name, table_name }) => table_name === table && !isWanted(name),
      );
      return dropFrom(
        table,
        others.map(({ name }) => name),
        fields,
      );
    }),
  );
});

const dropFrom = Effect.fnUntraced(function* (
  table: string,
  indexes: readonly string[],
  fields: readonly Place[],
) {
  const { sql, batch } = yield* Database;
  const keysIn = (wanted: Place["place"]) =>
    fields.flatMap(({ key, place }) => (place === wanted ? [key] : []));
  const keys = fields.map(({ key }) => key);
  const inMore = keysIn("more");
  yield* batch([
    // SQLite refuses to drop a column that an index or a trigger uses.
    ...indexes.map((name) => sql.unsafe<object>(`DROP INDEX IF EXISTS ${identifier(name)}`)),
    ...keys.map((key) =>
      sql.unsafe<object>(`DROP TRIGGER IF EXISTS ${identifier(`${table} ${key}`)}`),
    ),
    ...keysIn("column").map((key) =>
      sql.unsafe<object>(`ALTER TABLE ${identifier(table)} DROP COLUMN ${identifier(key)}`),
    ),
    ...(inMore.length
      ? [
          sql.unsafe<object>(`UPDATE ${identifier(table)} SET more = json_patch(more, ?)`, [
            withoutKeys(inMore),
          ]),
        ]
      : []),
    ...(keys.length ? yield* dropCopies(table, keys) : []),
    sql`DELETE FROM pakshi_columns WHERE table_name = ${table}
      AND key IN (SELECT value FROM json_each(${JSON.stringify(keys)}))`,
  ]);
});
