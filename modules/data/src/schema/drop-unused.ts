import { SiteDefinitionSchema } from "@repo/definition/schema";
import { Database } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { openCollections, readPlaces } from "./collections.ts";
import { indexesOf } from "./indexes.ts";
import { identifier } from "./text.ts";

/** A release is prepared a few minutes before it is stored, and must find its columns then. */
const keepAfterPrepare = 86_400_000;

const readDefinitions = Effect.gen(function* () {
  const { sql } = yield* Database;
  return yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ definition: Schema.fromJsonString(SiteDefinitionSchema) }),
    execute: () => sql`SELECT definition FROM pakshi_releases`,
  })();
});

/**
 * Removes the columns and indexes that no stored release uses, with the values in them. Until then
 * every release that is still stored finds what it saved.
 */
export const dropUnused = Effect.fn("data.dropUnused")(function* () {
  const { sql, batch } = yield* Database;
  const places = yield* readPlaces;
  const usedKeys = new Set<string>();
  const usedIndexes = new Set<string>();
  for (const { definition } of yield* readDefinitions) {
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
  const old = yield* sql<{ table_name: string; key: string; place: "column" | "more" }>`
    SELECT table_name, key, place FROM pakshi_columns WHERE wanted_at < ${before}`;
  const unused = old.filter(({ table_name, key }) => !usedKeys.has(`${table_name} ${key}`));
  const indexes = yield* sql<{ name: string; table_name: string }>`
    SELECT name, tbl_name AS table_name FROM sqlite_schema WHERE type = 'index'
      AND sql IS NOT NULL AND tbl_name IN (SELECT table_name FROM pakshi_columns)`;

  for (const table of new Set([...indexes, ...unused].map(({ table_name }) => table_name))) {
    const columns = unused.filter(({ table_name }) => table_name === table);
    const isWanted = (name: string) =>
      usedIndexes.has(name) && !columns.some(({ key }) => name.includes(identifier(key)));
    yield* batch([
      // D1 refuses to drop a column that an index or a trigger uses.
      ...indexes
        .filter(({ name, table_name }) => table_name === table && !isWanted(name))
        .map(({ name }) => sql.unsafe<object>(`DROP INDEX IF EXISTS ${identifier(name)}`)),
      ...columns.flatMap(({ key, place }) => [
        sql.unsafe<object>(`DROP TRIGGER IF EXISTS ${identifier(`${table} ${key}`)}`),
        place === "column"
          ? sql.unsafe<object>(`ALTER TABLE ${identifier(table)} DROP COLUMN ${identifier(key)}`)
          : sql.unsafe<object>(`UPDATE ${identifier(table)} SET more = json_remove(more, ?)`, [
              `$."${key}"`,
            ]),
        sql`DELETE FROM pakshi_columns WHERE table_name = ${table} AND key = ${key}`,
      ]),
    ]);
  }
});
