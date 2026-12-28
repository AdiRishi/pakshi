import { Database, isOneOf, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { isModerated } from "../writing/moderation.ts";

const readStanding = rowsOf(
  Schema.Struct({
    id: Schema.String,
    source: Schema.String,
    saved_revision: Schema.NullOr(Schema.String),
    is_same: Schema.BooleanFromBit,
    is_published: Schema.BooleanFromBit,
  }),
);

function standingOf(collection: Collection) {
  const { table, definition } = collection;
  if (isContent(definition))
    return {
      isSame: `EXISTS (SELECT 1 FROM pakshi_entries e
        WHERE e.collection = i.collection AND e.id = i.entry
          AND e.revision = i.saved_revision AND e.deleted_at IS NULL)`,
      isPublished: `i.published_in IS NOT NULL AND EXISTS (
        SELECT 1 FROM ${identifier(table)} l WHERE l.id = i.entry)`,
    };
  const unchanged = `EXISTS (SELECT 1 FROM ${identifier(table)} e
    WHERE e.id = i.entry AND e.version = i.saved_revision AND e.deleted_at IS NULL)`;
  if (!isModerated(collection)) return { isSame: unchanged, isPublished: "1" };

  // Sending a record back changes its moderation state without changing the record version.
  const moderation = `SELECT 1 FROM pakshi_moderated m
    WHERE m.collection = i.collection AND m.id = i.entry`;
  return {
    isSame: `${unchanged} AND NOT EXISTS (${moderation} AND m.state = 'sent_back')`,
    isPublished: `NOT EXISTS (${moderation})`,
  };
}

/**
 * The entries that imports have made, or those with these IDs, and whether they are still as an
 * import left them. The only entry of a single is there as well if staff wrote it.
 */
const readImported = Effect.fnUntraced(function* (
  collection: Collection,
  only: readonly string[] | null = null,
) {
  const { sql } = yield* Database;
  const { name, definition } = collection;
  const { isSame, isPublished } = standingOf(collection);
  const single =
    definition.made === "single"
      ? `UNION ALL SELECT collection, id, '', NULL, NULL FROM pakshi_entries
        WHERE collection = ?1 AND id NOT IN (SELECT entry FROM pakshi_imported WHERE collection = ?1)`
      : "";
  return yield* readStanding(
    sql.unsafe(
      `SELECT i.entry AS id, i.source, i.saved_revision, ${isSame} AS is_same,
      ${isPublished} AS is_published
    FROM (SELECT collection, entry, source, saved_revision, published_in FROM pakshi_imported
      ${single}) i
    WHERE i.collection = ?1 ${only ? "AND i.entry IN (SELECT value FROM json_each(?2))" : ""}`,
      only ? [name, JSON.stringify(only)] : [name],
    ),
  );
});

export const listImported = Effect.fnUntraced(function* (
  collection: Collection,
  only?: readonly string[],
) {
  const rows = yield* readImported(collection, only);
  return rows.map(({ id, source, is_same, is_published }) => ({
    id,
    source,
    isPublished: is_published,
    isStaffs: !is_same,
  }));
});

export const changedImport = (collection: string) =>
  new Refusal({
    code: "condition",
    message: "This item does not match a saved import, so it stays as it is.",
    collection,
  });

/** A later staff edit must still fail the revision check when the batch commits. */
export const findImported = Effect.fnUntraced(function* (
  collection: Collection,
  ids: readonly string[],
) {
  const found = yield* readImported(collection, ids);
  const revisions = new Map<string, string>();
  for (const { id, is_same, saved_revision } of found) {
    if (!is_same || saved_revision === null) return yield* changedImport(collection.name);
    revisions.set(id, saved_revision);
  }
  return revisions;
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
  const content = isContent(definition);
  const join = content
    ? "pakshi_entries e ON e.collection = ?1 AND e.id = s.value ->> 'id'"
    : `${identifier(table)} e ON e.id = s.value ->> 'id'`;
  return sql.unsafe<object>(
    `INSERT INTO pakshi_imported (collection, entry, source, saved_revision, people)
      SELECT ?1, e.id, s.value ->> 'source', e.${content ? "revision" : "version"}, s.value ->> 'people'
      FROM json_each(?2) s CROSS JOIN ${join} WHERE true
      ON CONFLICT DO UPDATE SET source = excluded.source, saved_revision = excluded.saved_revision,
        people = excluded.people${content ? ", published_in = NULL" : ""}`,
    [name, JSON.stringify(saved)],
  );
});
