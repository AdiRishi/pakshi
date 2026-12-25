import { Published } from "@repo/data";
import { embedding } from "@repo/definition";
import { Call } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { savedAtOnce } from "../meaning/meaning.ts";
import { cutIntoPassages } from "../text/passages.ts";
import { wordsOf } from "../text/words.ts";
import { removePassages, type EntryName, type Passage } from "./passages.ts";
import { openIndex } from "./search-index.ts";

/** Makes the index of one entry fit what is published of it now. */
export const updateJob = call("search.update", {
  input: { collection: Schema.String, entry: Schema.String },
  output: Schema.Void,
});

/**
 * Part of every passage's ID, so that a change makes the whole index again. Raise the number when
 * passages are cut, or their words are read, in another way.
 */
export const howItIsMade = `1 ${embedding.model}`;

interface NewPassage extends Passage {
  readonly language: string;
}

const digest = (text: string) =>
  Effect.promise(async () => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    // Vectorize takes IDs of up to 64 bytes.
    return new Uint8Array(bytes).toHex().slice(0, 40);
  });

/** What the index should have of an entry, by ID. A passage that stays the same keeps its ID. */
const readPassages = Effect.fnUntraced(function* ({ collection, entry }: EntryName) {
  const { search } = (yield* Call).release.definition;
  const texts = yield* (yield* Published).texts(
    { collection, id: entry },
    search?.[collection] ?? [],
  );
  const cut = [...texts].flatMap(([language, fields]) =>
    fields.flatMap(({ field, lines }) =>
      cutIntoPassages(lines, language).map(({ at, text }) => ({ language, field, at, text })),
    ),
  );
  const named = yield* Effect.forEach(cut, ({ language, field, at, text }) =>
    Effect.map(
      digest(JSON.stringify([howItIsMade, collection, entry, language, field, at, text])),
      (id): NewPassage => ({ id, collection, entry, language, field, at, text }),
    ),
  );
  return new Map(named.map((passage) => [passage.id, passage]));
});

const addPassages = Effect.fnUntraced(function* (added: readonly NewPassage[]) {
  const { passages, meaning } = yield* openIndex;
  const { sql, batch } = passages;
  yield* meaning.save(added);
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

/** Only what changed is read by the model, so an entry that stayed the same costs nothing. */
export const update = Effect.fn("search.update")(function* (name: EntryName) {
  const { sql } = (yield* openIndex).passages;
  let wanted = yield* readPassages(name);
  for (;;) {
    const there = yield* sql<{ id: string }>`SELECT id FROM passages
      WHERE collection = ${name.collection} AND entry = ${name.entry}`;
    const known = new Set(there.map(({ id }) => id));
    const added = [...wanted.values()].filter(({ id }) => !known.has(id));
    for (const some of Arr.chunksOf(added, savedAtOnce)) yield* addPassages(some);
    yield* removePassages([...known].filter((id) => !wanted.has(id)));

    // Somebody can publish it again in the meantime, and then another job works beside this one.
    const now = yield* readPassages(name);
    if (now.size === wanted.size && [...now.keys()].every((id) => wanted.has(id))) return;
    wanted = now;
  }
});
