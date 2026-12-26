import { Files } from "@repo/files";
import { Database, forgetOldReleases } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { eachForItself } from "./each-for-itself.ts";
import { forgetOldNotes, forgetPastRetain } from "./retaining.ts";
import { Collections } from "./schema/collections.ts";
import { dropUnused } from "./schema/drop-unused.ts";
import { collectionOf } from "./schema/layout.ts";
import { identifier } from "./schema/text.ts";

const keepDeleted = 30 * 86_400_000;
const atOnce = 100;

/** Every table of records, also those of a collection that the live release doesn't have. */
const recordTables = Effect.gen(function* () {
  const { sql } = yield* Database;
  const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name GLOB 'records_*'`;
  return tables.map(({ name }) => name);
});

const forgetRecords = Effect.fnUntraced(function* (table: string, now: number) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  const place = identifier(table);
  // A payment that nobody finished. Whoever writes next gives its place away, and maybe nobody does.
  yield* sql.unsafe(
    `UPDATE ${place} SET deleted_at = held_until WHERE held_until <= ? AND deleted_at IS NULL`,
    [now],
  );
  const collection = collectionOf(table).name;
  for (;;) {
    const old = yield* sql.unsafe<{ id: string }>(
      `SELECT id FROM ${place} WHERE deleted_at < ? ORDER BY deleted_at LIMIT ${atOnce}`,
      [now - keepDeleted],
    );
    const ids = old.map(({ id }) => id);
    yield* batch([
      files.forget(collection, ids),
      sql.unsafe<object>(`DELETE FROM ${place} WHERE id IN (SELECT value FROM json_each(?))`, [
        JSON.stringify(ids),
      ]),
    ]);
    if (old.length < atOnce) return;
  }
});

const forgetEntries = Effect.fnUntraced(function* (now: number) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  for (;;) {
    const old = yield* sql<{ collection: string; id: string }>`
      SELECT collection, id FROM pakshi_entries WHERE deleted_at < ${now - keepDeleted}
      ORDER BY deleted_at LIMIT ${atOnce}`;
    for (const { collection, id } of old)
      yield* batch([
        files.forget(collection, [id]),
        sql`DELETE FROM pakshi_versions WHERE collection = ${collection} AND entry = ${id}`,
        sql`DELETE FROM pakshi_addresses WHERE collection = ${collection} AND entry = ${id}`,
        sql`DELETE FROM pakshi_old_paths WHERE collection = ${collection} AND entry = ${id}`,
        sql`DELETE FROM pakshi_entries WHERE collection = ${collection} AND id = ${id}`,
      ]);
    if (old.length < atOnce) return;
  }
});

/**
 * Forgets what a collection keeps no longer than its `retain`, what was deleted 30 days ago, with
 * its files, and what no release needs any more. What
 * fails doesn't stop the rest, and at the end the job fails with it, so that owners see it.
 */
export const tidy = Effect.fn("data.tidy")(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const tables = yield* recordTables;
  const collections = yield* (yield* Collections).all;
  yield* eachForItself([
    ...tables.map((table) => forgetRecords(table, now)),
    forgetEntries(now),
    sql`DELETE FROM pakshi_previews WHERE ends_at < ${now}`,
    forgetOldReleases,
    dropUnused(),
    ...[...collections.values()].map((collection) => forgetPastRetain(collection, now)),
    forgetOldNotes(collections.values()),
  ]);
});
