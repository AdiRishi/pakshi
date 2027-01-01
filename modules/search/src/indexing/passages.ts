import type { SearchFields } from "@repo/definition";
import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { wordsOf } from "../text/words.ts";
import { SearchIndex } from "./search-index.ts";

/** A passage of a published entry, as the index has it. */
export const Passage = Schema.Struct({
  id: Schema.String,
  collection: Schema.String,
  entry: Schema.String,
  language: Schema.String,
  field: Schema.String,
  at: Schema.NullOr(Schema.Finite),
  text: Schema.String,
});
export type Passage = typeof Passage.Type;
const readPassages = rowsOf(Passage);

export interface NewPassage extends Passage {
  readonly private: number;
  readonly indexing: SearchFields[string];
}

export const passageColumns = "p.id, p.collection, p.entry, p.language, p.field, p.at, p.text";

/** Those that are still there, by their ID. */
export const findPassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const rows =
    yield* readPassages(sql`SELECT ${sql.literal(passageColumns)} FROM semantic_passages p
    WHERE ${isOneOf(sql, "p.id", ids)}`);
  return new Map(rows.map((passage) => [passage.id, passage]));
});

/** Bound the JSON parameter size for long recordings. */
const passagesAtOnce = 500;

const removeSome = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const there = isOneOf(sql, "id", ids);
  if (yield* SearchIndex)
    yield* sql`INSERT OR REPLACE INTO search_changes (id) SELECT id FROM semantic_passages WHERE ${there}`;
  yield* sql`DELETE FROM passage_words WHERE rowid IN (SELECT number FROM passages WHERE ${there})`;
  yield* sql`DELETE FROM passages WHERE ${there}`;
});

const addSome = Effect.fnUntraced(function* (added: readonly NewPassage[]) {
  const { sql } = yield* Database;
  const all = JSON.stringify(added);
  const words = added
    .filter(({ indexing }) => indexing !== "semantic")
    .map(({ id, text, language }) => [id, wordsOf(text, language).join(" ")]);
  if (yield* SearchIndex)
    yield* sql`INSERT OR REPLACE INTO search_changes (id) SELECT value ->> 'id' FROM json_each(${all})
    WHERE value ->> 'indexing' <> 'fullText'`;
  yield* sql`INSERT INTO passages (id, collection, entry, language, field, at, private, text, indexing)
    SELECT value ->> 'id', value ->> 'collection', value ->> 'entry', value ->> 'language',
      value ->> 'field', value ->> 'at', value ->> 'private', value ->> 'text', value ->> 'indexing'
    FROM json_each(${all})`;
  yield* sql`INSERT INTO passage_words (rowid, words)
    SELECT p.number, new.value ->> 1 FROM json_each(${JSON.stringify(words)}) new
    JOIN passages p ON p.id = new.value ->> 0
  `;
});

export const removePassages = (ids: readonly string[]) =>
  Effect.forEach(Arr.chunksOf(ids, passagesAtOnce), removeSome, { discard: true });

export const addPassages = (added: readonly NewPassage[]) =>
  Effect.forEach(Arr.chunksOf(added, passagesAtOnce), addSome, { discard: true });
