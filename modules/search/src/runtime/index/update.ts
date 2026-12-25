import { Published } from "@repo/data";
import { embedding } from "@repo/definition";
import { Call } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { savedAtOnce } from "../meaning/meaning.ts";
import { cutIntoPassages, type Line } from "../text/passages.ts";
import { wordsOf } from "../text/words.ts";
import { digest } from "./digest.ts";
import { removePassages, type EntryName, type Passage } from "./passages.ts";
import { openIndex } from "./search-index.ts";

/** Makes the index fit what is published of some entries now. */
export const updateJob = call("search.update", {
  input: { collection: Schema.String, entries: Schema.Array(Schema.String) },
  output: Schema.Void,
});

/**
 * Part of every passage's ID, so that a change makes the whole index again. Raise the number when
 * passages are cut, or their words are read, in another way.
 */
export const howItIsMade = `1 ${embedding.model}`;

interface NewPassage extends Passage {
  readonly language: string;
  /** What the model reads before it, to know what it is about. Nobody sees that. */
  readonly title: string | null;
}

const longestTitle = 200;

/** A short field, such as a title, says what the first passage of the next one is about. */
const titleIn = ([only, another]: readonly Line[] = []) =>
  only && !another && only.text.length <= longestTitle ? only.text : null;

const readEntry = Effect.fnUntraced(function* ({ collection, entry }: EntryName) {
  const { search } = (yield* Call).release.definition;
  const texts = yield* (yield* Published).texts(
    { collection, id: entry },
    search?.[collection] ?? [],
  );
  const cut = [...texts].flatMap(([language, fields]) => {
    const passages = fields.map(({ lines }) => cutIntoPassages(lines, language));
    return fields.flatMap(({ field }, index) =>
      (passages[index] ?? []).map(({ at, text }, place) => ({
        language,
        field,
        at,
        title: place === 0 ? titleIn(passages[index - 1]) : null,
        text,
      })),
    );
  });
  return yield* Effect.forEach(cut, (passage) =>
    Effect.map(
      digest(JSON.stringify([howItIsMade, collection, entry, passage])),
      (id): NewPassage => ({ id, collection, entry, ...passage }),
    ),
  );
});

interface Entries {
  readonly collection: string;
  readonly entries: readonly string[];
}

/** What the index should have, by ID. A passage that stays the same keeps its ID. */
const readPassages = Effect.fnUntraced(function* ({ collection, entries }: Entries) {
  const passages = yield* Effect.forEach(entries, (entry) => readEntry({ collection, entry }), {
    concurrency: 5,
  });
  return new Map(passages.flat().map((passage) => [passage.id, passage]));
});

const addPassages = Effect.fnUntraced(function* (added: readonly NewPassage[]) {
  const { passages, meaning } = yield* openIndex;
  const { sql, batch } = passages;
  yield* meaning.save(
    added.map(({ title, text, ...passage }) => ({
      ...passage,
      text: title === null ? text : `${title}\n${text}`,
    })),
  );
  const words = added.map(({ id, text, language }) => [id, wordsOf(text, language).join(" ")]);
  // The same job can arrive twice, and then the passages are there already.
  yield* batch([
    sql`INSERT INTO passages (id, collection, entry, language, field, at, text)
      SELECT value ->> 'id', value ->> 'collection', value ->> 'entry', value ->> 'language',
        value ->> 'field', value ->> 'at', value ->> 'text'
      FROM json_each(${JSON.stringify(added)}) WHERE true ON CONFLICT (id) DO NOTHING`,
    sql`INSERT INTO passage_words (rowid, words)
      SELECT p.number, new.value ->> 1 FROM json_each(${JSON.stringify(words)}) new
      JOIN passages p ON p.id = new.value ->> 0
      WHERE NOT EXISTS (SELECT 1 FROM passage_words w WHERE w.rowid = p.number)`,
  ]);
});

/** Vectorize refuses more than about ten at a time, and people publish while this runs. */
const writesAtOnce = 4;

/** Only what changed is read by the model, so an entry that stayed the same costs nothing. */
export const update = Effect.fn("search.update")(function* (asked: Entries) {
  const { sql } = (yield* openIndex).passages;
  let wanted = yield* readPassages(asked);
  for (;;) {
    const there = yield* sql<{ id: string }>`SELECT id FROM passages
      WHERE collection = ${asked.collection}
        AND entry IN (SELECT value FROM json_each(${JSON.stringify(asked.entries)}))`;
    const known = new Set(there.map(({ id }) => id));
    const added = [...wanted.values()].filter(({ id }) => !known.has(id));
    yield* Effect.forEach(Arr.chunksOf(added, savedAtOnce), addPassages, {
      concurrency: writesAtOnce,
      discard: true,
    });
    yield* removePassages([...known].filter((id) => !wanted.has(id)));

    // Somebody can publish one again in the meantime, and then another job works beside this one.
    const now = yield* readPassages(asked);
    if (now.size === wanted.size && [...now.keys()].every((id) => wanted.has(id))) return;
    wanted = now;
  }
});
