import { access } from "@repo/access/contract";
import { Files } from "@repo/files";
import {
  ask,
  Database,
  forgetOldReleases,
  forgetThings,
  isOneOf,
  letOthersIn,
  rowsOf,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { eachForItself } from "./each-for-itself.ts";
import { forgetDrafts } from "./publishing/versions.ts";
import { forgetPastRetain } from "./retaining.ts";
import { dropUnused } from "./schema/drop-unused.ts";
import { collectionOf } from "./schema/layout.ts";
import { findLateComers } from "./writing/moderation.ts";

const keepDeleted = 30 * 86_400_000;
const atOnce = 100;

const readNames = rowsOf(Schema.Struct({ name: Schema.String }));
const readIds = rowsOf(Schema.Struct({ id: Schema.String }));
const readVersions = rowsOf(
  Schema.Struct({ version: Schema.String, collection: Schema.String, id: Schema.String }),
);
const readNamed = rowsOf(Schema.Struct({ collection: Schema.String, id: Schema.String }));

/** Every table of records, also those of a collection that the live release doesn't have. */
const recordTables = Effect.gen(function* () {
  const { sql } = yield* Database;
  const tables = yield* readNames(sql`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name GLOB 'records_*'`);
  return tables.map(({ name }) => name);
});

const forgetEntriesOf = Effect.fnUntraced(function* (collection: string, ids: readonly string[]) {
  const { sql } = yield* Database;
  const listed = sql<object>`SELECT value FROM json_each(${JSON.stringify(ids)})`;
  return yield* forgetThings({ kind: "entry", collection, ids: listed, staysInLog: true });
});

const forgetRecords = Effect.fnUntraced(function* (table: string, now: number) {
  const { sql } = yield* Database;
  const files = yield* Files;
  // A payment that nobody finished. Whoever writes next gives its place away, and maybe nobody does.
  yield* sql`UPDATE ${sql(table)} SET deleted_at = held_until
    WHERE held_until <= ${now} AND deleted_at IS NULL`;
  const collection = collectionOf(table).name;
  for (;;) {
    const old = yield* readIds(sql`SELECT id FROM ${sql(table)}
      WHERE deleted_at < ${now - keepDeleted} ORDER BY deleted_at LIMIT ${atOnce}`);
    const ids = old.map(({ id }) => id);
    yield* transaction(
      Effect.gen(function* () {
        yield* files.forget(collection, ids);
        for (const statement of yield* forgetEntriesOf(collection, ids)) yield* statement;
        yield* ask(access, "forget", { collection, ids });
        yield* sql`DELETE FROM ${sql(table)} WHERE ${isOneOf(sql, "id", ids)}`;
      }),
    );
    if (old.length < atOnce) return;
    yield* letOthersIn;
  }
});

const forgetEntries = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  const files = yield* Files;
  for (;;) {
    const old = yield* readNamed(sql`SELECT collection, id FROM pakshi_entries
      WHERE deleted_at < ${now - keepDeleted} ORDER BY deleted_at LIMIT ${atOnce}`);
    for (const { collection, id } of old) {
      const isIts = sql`collection = ${collection} AND entry = ${id}`;
      yield* transaction(
        Effect.gen(function* () {
          yield* files.forget(collection, [id]);
          for (const statement of yield* forgetEntriesOf(collection, [id])) yield* statement;
          yield* ask(access, "forget", { collection, ids: [id] });
          yield* sql`DELETE FROM pakshi_versions WHERE ${isIts}`;
          yield* sql`DELETE FROM pakshi_addresses WHERE ${isIts}`;
          yield* sql`DELETE FROM pakshi_old_paths WHERE ${isIts}`;
          yield* sql`DELETE FROM pakshi_entries WHERE collection = ${collection} AND id = ${id}`;
        }),
      );
    }
    if (old.length < atOnce) return;
    yield* letOthersIn;
  }
});

/** Drafts that somebody has changed since. What was online stays for as long as the entry does. */
const forgetOldDrafts = Effect.fnUntraced(function* (now: number) {
  const { sql } = yield* Database;
  const { batch } = yield* Database;
  for (;;) {
    const old = yield* readVersions(sql`SELECT id AS version, collection, entry AS id
      FROM pakshi_versions WHERE replaced_at < ${now - keepDeleted} LIMIT ${atOnce}`);
    yield* batch(yield* forgetDrafts(old)).pipe(Effect.catchTag("RuleBroken", Effect.die));
    if (old.length < atOnce) return;
    yield* letOthersIn;
  }
});

type Part = Effect.Effect<
  unknown,
  Effect.Error<ReturnType<typeof forgetRecords> | ReturnType<typeof dropUnused>>,
  Effect.Services<ReturnType<typeof forgetRecords>>
>;

/**
 * Starts the deleting of what a collection keeps no longer than its `retain`, and forgets what was
 * deleted 30 days ago, with its files, and what no release needs any more. What fails doesn't stop
 * the rest, and at the end the job fails with it, so that owners see it.
 */
export const tidy = Effect.fn("data.tidy")(function* () {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  const tables = yield* recordTables;
  const started = yield* Effect.result(forgetPastRetain);
  const work = [
    ...tables.map((table) => forgetRecords(table, now)),
    forgetEntries(now),
    forgetOldDrafts(now),
    sql`DELETE FROM pakshi_previews WHERE ends_at < ${now}`,
    forgetOldReleases,
    findLateComers,
    dropUnused(),
  ];
  yield* eachForItself<Effect.Error<(typeof work)[number]>, Effect.Services<(typeof work)[number]>>(
    work,
  );
  if (Result.isFailure(started)) return yield* started.failure;
});
