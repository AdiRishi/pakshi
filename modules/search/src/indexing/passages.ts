import { Database, isOneOf, rowsOf, transaction } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { wordsOf } from "../text/words.ts";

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
  /** What the model reads before it, to know what it is about. Nobody sees that. */
  readonly title: string | null;
}

export const passageColumns = "p.id, p.collection, p.entry, p.language, p.field, p.at, p.text";

/** Those that are still there, by their ID. */
export const findPassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readPassages(sql`SELECT ${sql.literal(passageColumns)} FROM passages p
    WHERE ${isOneOf(sql, "p.id", ids)}`);
  return new Map(rows.map((passage) => [passage.id, passage]));
});

/** Keeps each transaction small, because nobody else gets an answer from the site's object meanwhile. */
const passagesAtOnce = 500;

const removeSome = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql } = yield* Database;
  const there = sql`FROM passages WHERE ${isOneOf(sql, "id", ids)}`;
  yield* sql`INSERT OR REPLACE INTO unlearned (id) SELECT id ${there}`;
  yield* sql`DELETE FROM passage_words WHERE rowid IN (SELECT number ${there})`;
  yield* sql`DELETE ${there}`;
});

const addSome = Effect.fnUntraced(function* (added: readonly NewPassage[]) {
  const { sql } = yield* Database;
  const all = JSON.stringify(added);
  const words = added.map(({ id, text, language }) => [id, wordsOf(text, language).join(" ")]);
  yield* sql`INSERT OR REPLACE INTO unlearned (id) SELECT value ->> 'id' FROM json_each(${all})
    WHERE value ->> 'id' NOT IN (SELECT id FROM passages)`;
  yield* sql`INSERT INTO passages (id, collection, entry, language, field, at, title, text)
    SELECT value ->> 'id', value ->> 'collection', value ->> 'entry', value ->> 'language',
      value ->> 'field', value ->> 'at', value ->> 'title', value ->> 'text'
    FROM json_each(${all}) WHERE true ON CONFLICT (id) DO NOTHING`;
  yield* sql`INSERT INTO passage_words (rowid, words)
    SELECT p.number, new.value ->> 1 FROM json_each(${JSON.stringify(words)}) new
    JOIN passages p ON p.id = new.value ->> 0
    WHERE NOT EXISTS (SELECT 1 FROM passage_words w WHERE w.rowid = p.number)`;
});

/** Vectorize hears of it later, so both this and `addPassages` work while Cloudflare's AI fails. */
export const removePassages = (ids: readonly string[]) =>
  Effect.forEach(Arr.chunksOf(ids, passagesAtOnce), (some) => transaction(removeSome(some)), {
    discard: true,
  });

/** Another job can have added the same ones in the meantime, and then they stay as they are. */
export const addPassages = (added: readonly NewPassage[]) =>
  Effect.forEach(Arr.chunksOf(added, passagesAtOnce), (some) => transaction(addSome(some)), {
    discard: true,
  });
