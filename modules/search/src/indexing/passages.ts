import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { wordsOf } from "../text/words.ts";
import { SearchIndex } from "./search-index.ts";

/** A passage of a published entry, as the index has it. */
export interface Passage {
  readonly id: string;
  readonly collection: string;
  readonly entry: string;
  readonly language: string;
  readonly field: string;
  readonly at: number | null;
  readonly text: string;
}

export interface NewPassage extends Passage {
  /** What the model reads before it, to know what it is about. Nobody sees that. */
  readonly title: string | null;
}

export const passageColumns = "p.id, p.collection, p.entry, p.language, p.field, p.at, p.text";

/** Those that are still there, by their ID. */
export const findPassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { passages } = yield* SearchIndex;
  const rows = yield* passages.sql.unsafe<Passage>(
    `SELECT ${passageColumns} FROM passages p WHERE p.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((passage) => [passage.id, passage]));
});

/** Keeps each batch small, because nobody else gets an answer from the site's object while it runs. */
const passagesAtOnce = 500;

/** Vectorize hears of it later, so both this and `addPassages` work while Cloudflare's AI fails. */
export const removePassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { sql, batch } = (yield* SearchIndex).passages;
  for (const some of Arr.chunksOf(ids, passagesAtOnce)) {
    const there = sql`FROM passages WHERE id IN (SELECT value FROM json_each(${JSON.stringify(some)}))`;
    yield* batch([
      sql`INSERT OR REPLACE INTO unlearned (id) SELECT id ${there}`,
      sql`DELETE FROM passage_words WHERE rowid IN (SELECT number ${there})`,
      sql`DELETE ${there}`,
    ]);
  }
});

/** Another job can have added the same ones in the meantime, and then they stay as they are. */
export const addPassages = Effect.fnUntraced(function* (added: readonly NewPassage[]) {
  const { sql, batch } = (yield* SearchIndex).passages;
  for (const some of Arr.chunksOf(added, passagesAtOnce)) {
    const all = JSON.stringify(some);
    const words = some.map(({ id, text, language }) => [id, wordsOf(text, language).join(" ")]);
    yield* batch([
      sql`INSERT OR REPLACE INTO unlearned (id) SELECT value ->> 'id' FROM json_each(${all})
        WHERE value ->> 'id' NOT IN (SELECT id FROM passages)`,
      sql`INSERT INTO passages (id, collection, entry, language, field, at, title, text)
        SELECT value ->> 'id', value ->> 'collection', value ->> 'entry', value ->> 'language',
          value ->> 'field', value ->> 'at', value ->> 'title', value ->> 'text'
        FROM json_each(${all}) WHERE true ON CONFLICT (id) DO NOTHING`,
      sql`INSERT INTO passage_words (rowid, words)
        SELECT p.number, new.value ->> 1 FROM json_each(${JSON.stringify(words)}) new
        JOIN passages p ON p.id = new.value ->> 0
        WHERE NOT EXISTS (SELECT 1 FROM passage_words w WHERE w.rowid = p.number)`,
    ]);
  }
});
