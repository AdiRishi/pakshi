import { Database, isOneOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { isContent, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { isModerated } from "../writing/moderation.ts";

const readStanding = rowsOf(
  Schema.Struct({
    id: Schema.String,
    source: Schema.String,
    is_same: Schema.BooleanFromBit,
    is_published: Schema.BooleanFromBit,
    was_published: Schema.BooleanFromBit,
  }),
);

/** SQL that says where an entry `i` that an import made stands now. */
function standingOf(collection: Collection) {
  const { name, table, definition } = collection;
  if (!isContent(definition)) {
    const waits = `EXISTS (SELECT 1 FROM pakshi_moderated m
      WHERE m.collection = ${literal(name)} AND m.id = i.entry`;
    return {
      // Only somebody who saves it changes `updated_at`.
      isSame: `EXISTS (SELECT 1 FROM ${identifier(table)} e
        WHERE e.id = i.entry AND e.updated_at = i.saved_at AND e.deleted_at IS NULL)`,
      isPublished: isModerated(collection) ? `NOT ${waits})` : "1",
      // What staff have sent back is theirs, as an entry that they took offline.
      wasPublished: isModerated(collection) ? `${waits} AND m.state = 'sent_back')` : "1",
    };
  }
  return {
    // SQLite would read the entries themselves, and with them all of their drafts.
    isSame: `EXISTS (SELECT 1 FROM pakshi_entries e INDEXED BY pakshi_entries_newest
        WHERE e.collection = i.collection
        AND e.updated_at = i.saved_at AND e.id = i.entry AND e.deleted_at IS NULL)
      AND i.entry NOT IN (SELECT id FROM pakshi_entries INDEXED BY pakshi_entries_due
        WHERE publish_at IS NOT NULL AND collection = ?1)`,
    isPublished: `EXISTS (SELECT 1 FROM ${identifier(table)} l WHERE l.id = i.entry)`,
    wasPublished: `EXISTS (SELECT 1 FROM pakshi_versions v
      WHERE v.collection = i.collection AND v.entry = i.entry
        AND v.published_at IS NOT NULL)`,
  };
}

/**
 * The entries that imports have made, or those with these IDs, and whether they are still as an
 * import left them. The only entry of a single is there as well if staff wrote it.
 */
export const listImported = Effect.fnUntraced(function* (
  collection: Collection,
  only: readonly string[] | null = null,
) {
  const { sql } = yield* Database;
  const { name, definition } = collection;
  const { isSame, isPublished, wasPublished } = standingOf(collection);
  const rows = yield* readStanding(
    sql.unsafe(
      `SELECT i.entry AS id, i.source, ${isSame} AS is_same,
      ${isPublished} AS is_published, ${wasPublished} AS was_published
    FROM (SELECT collection, entry, source, saved_at FROM pakshi_imported
      ${definition.made === "single" ? "UNION ALL SELECT collection, id, '', NULL FROM pakshi_entries WHERE collection = ?1 AND id NOT IN (SELECT entry FROM pakshi_imported WHERE collection = ?1)" : ""}) i
    WHERE i.collection = ?1 ${only ? "AND i.entry IN (SELECT value FROM json_each(?2))" : ""}`,
      only ? [name, JSON.stringify(only)] : [name],
    ),
  );
  return rows.map(({ id, source, is_same, is_published, was_published }) => ({
    id,
    source,
    isPublished: is_published,
    isStaffs: !is_same || (was_published && !is_published),
  }));
});

/** The IDs of those that an import has made. It refuses if one isn't as an import left it. */
export const findImported = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
) {
  const found = yield* listImported(collection, ids);
  if (!found.some(({ isStaffs }) => isStaffs)) return new Set(found.map(({ id }) => id));
  return yield* new Refusal({
    code: "condition",
    message: "Somebody has changed this since it was imported, so it stays as it is.",
    collection: collection.name,
  });
});

const readKey = rowsOf(Schema.Struct({ secret: Schema.String }));
/** What the IDs of an import are made with, and the hashes of whom its rows name. */
export const importKey = Effect.gen(function* () {
  const { sql } = yield* Database;
  const [found] = yield* readKey(sql`SELECT secret FROM pakshi_import_key`);
  return found
    ? Redacted.make(found.secret)
    : yield* Effect.die(new Error("The key of the imports is missing."));
});

/** Whom the cells of a row name, each as a hash of the address, by the name of the field. */
const People = Schema.Record(Schema.String, Schema.String);
export type NamedPeople = typeof People.Type;
const readNamed = rowsOf(
  Schema.Struct({ id: Schema.String, people: Schema.fromJsonString(People) }),
);
/** Whom these rows named when they were last imported. */
export const findNamed = Effect.fnUntraced(function* (
  { name }: Collection,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const found = yield* readNamed(sql`SELECT entry AS id, people FROM pakshi_imported
    WHERE collection = ${name} AND people IS NOT NULL AND ${isOneOf(sql, "entry", ids)}`);
  return new Map(found.map(({ id, people }) => [id, people]));
});

/** Remembers what these entries were made from, for the batch that saves them. */
export const rememberImported = Effect.fnUntraced(function* (
  { name, table, definition }: Collection,
  saved: readonly {
    readonly id: string;
    readonly source: string;
    readonly people?: NamedPeople;
  }[],
) {
  const { sql } = yield* Database;
  const there = isContent(definition)
    ? "pakshi_entries e ON e.collection = ?1 AND e.id = s.value ->> 'id'"
    : `${identifier(table)} e ON e.id = s.value ->> 'id'`;
  return sql.unsafe<object>(
    `INSERT INTO pakshi_imported (collection, entry, source, saved_at, people)
      SELECT ?1, e.id, s.value ->> 'source', e.updated_at, s.value ->> 'people'
      FROM json_each(?2) s CROSS JOIN ${there} WHERE true
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_at = excluded.saved_at,
        people = excluded.people`,
    [name, JSON.stringify(saved)],
  );
});
