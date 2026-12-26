import { published } from "@repo/data/contract";
import { embedding } from "@repo/definition/hosting";
import { ask, Call, Database, hash, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { cutIntoPassages, type Line } from "../text/passages.ts";
import { addPassages, type NewPassage, removePassages } from "./passages.ts";

/**
 * Part of every passage's ID, so that a change makes the whole index again. Raise the number when
 * passages are cut, or their words are read, in another way.
 */
export const howItIsMade = `2 ${embedding.index}`;

const longestTitle = 200;

/** A short field, such as a title, says what the first passage of the next one is about. */
const titleIn = ([only, another]: readonly Line[] = []) =>
  only && !another && only.text.length <= longestTitle ? only.text : null;

/** What the index should have, by ID. A passage that stays the same keeps its ID. */
const readPassages = Effect.fnUntraced(function* (collection: string, entries: readonly string[]) {
  const { search, languages } = (yield* Call).release.definition;
  const fields = search?.[collection];
  if (!fields) return new Map<string, NewPassage>();
  const texts = yield* ask(published, "texts", { collection, ids: entries, fields, languages });
  const cut = texts.flatMap(({ id: entry, language, fields: found }) => {
    const passages = found.map(({ lines }) => cutIntoPassages(lines, language));
    return found.flatMap(({ field }, index) =>
      (passages[index] ?? []).map(({ at, text }, place) => ({
        collection,
        entry,
        language,
        field,
        at,
        title: place === 0 ? titleIn(passages[index - 1]) : null,
        text,
      })),
    );
  });
  const named = yield* Effect.forEach(cut, (passage) =>
    Effect.map(hash(JSON.stringify([howItIsMade, passage])), (id): NewPassage => ({
      id,
      ...passage,
    })),
  );
  return new Map(named.map((passage) => [passage.id, passage]));
});

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** Makes the passages and their words fit what is published of some entries now. */
export const update = Effect.fn("search.update")(function* (
  collection: string,
  entries: readonly string[],
) {
  const { sql } = yield* Database;
  // Somebody can publish in the meantime, and another job works beside this one. So it looks again
  // until there is nothing to do.
  for (;;) {
    const wanted = yield* readPassages(collection, entries);
    const there = yield* readIds(sql`SELECT id FROM passages
      WHERE collection = ${collection} AND ${isOneOf(sql, "entry", entries)}`);
    const known = new Set(there.map(({ id }) => id));
    const gone = [...known].filter((id) => !wanted.has(id));
    const added = [...wanted.values()].filter(({ id }) => !known.has(id));
    if (!gone.length && !added.length) return;
    yield* removePassages(gone);
    yield* addPassages(added);
  }
});
