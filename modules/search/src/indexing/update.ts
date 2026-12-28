import { published } from "@repo/data/contract";
import { embedding } from "@repo/definition/hosting";
import { ask, Call, Database, hash, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { cutIntoPassages } from "../text/passages.ts";
import { addPassages, type NewPassage, removePassages } from "./passages.ts";

export const howItIsMade = `4 ${embedding.index}`;

/** The ID includes the exact published words, visibility and seek point. An old hit cannot name a replacement. */
export const currentPassages = Effect.fnUntraced(function* (
  collection: string,
  ids: readonly string[],
  only?: string,
) {
  const { search, languages, collections } = (yield* Call).release.definition;
  const fields = search?.[collection];
  if (!fields) return new Map<string, NewPassage>();
  const texts = yield* ask(published, "texts", {
    collection,
    ids,
    fields,
    languages: only ? [only] : languages,
  });
  const current = new Map<string, NewPassage>();
  for (const { id: entry, language, fields: found } of texts) {
    for (const { field, lines } of found) {
      const definition = collections[collection]?.fields[field];
      const hidden = definition && "private" in definition && definition.private === true;
      for (const { at, text } of cutIntoPassages(lines, language)) {
        const passage = { collection, entry, language, field, at, text, private: hidden ? 1 : 0 };
        const id = yield* hash(howItIsMade, JSON.stringify(passage));
        current.set(id, { id, ...passage });
      }
    }
  }
  return current;
});

const readIds = rowsOf(Schema.Struct({ id: Schema.String }));

/** Runs inside the publication or rebuild transaction. */
export const update = Effect.fn("search.update")(function* (
  collection: string,
  entries: readonly string[],
) {
  const { sql } = yield* Database;
  const wanted = yield* currentPassages(collection, entries);
  const there = yield* readIds(sql`SELECT id FROM passages
      WHERE collection = ${collection} AND ${isOneOf(sql, "entry", entries)}`);
  const known = new Set(there.map(({ id }) => id));
  yield* removePassages([...known].filter((id) => !wanted.has(id)));
  yield* addPassages([...wanted.values()].filter(({ id }) => !known.has(id)));
});
