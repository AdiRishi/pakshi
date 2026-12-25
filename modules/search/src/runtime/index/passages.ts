import * as Effect from "effect/Effect";

import { openIndex } from "./search-index.ts";

export interface EntryName {
  readonly collection: string;
  readonly entry: string;
}

/** A passage of a published entry, as the index has it. */
export interface Passage extends EntryName {
  readonly id: string;
  readonly field: string;
  readonly at: number | null;
  readonly text: string;
}

export const passageColumns = "p.id, p.collection, p.entry, p.field, p.at, p.text";

/** Those that are still there, by their ID. */
export const findPassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  const { passages } = yield* openIndex;
  const rows = yield* passages.sql.unsafe<Passage>(
    `SELECT ${passageColumns} FROM passages p WHERE p.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  return new Map(rows.map((passage) => [passage.id, passage]));
});

export const removePassages = Effect.fnUntraced(function* (ids: readonly string[]) {
  if (!ids.length) return;
  const { passages, meaning } = yield* openIndex;
  const { sql, batch } = passages;
  const list = JSON.stringify(ids);
  // First, because an attempt that fails later is repeated with the passages that are still here.
  yield* meaning.remove(ids);
  yield* batch([
    sql`DELETE FROM passage_words WHERE rowid IN
      (SELECT number FROM passages WHERE id IN (SELECT value FROM json_each(${list})))`,
    sql`DELETE FROM passages WHERE id IN (SELECT value FROM json_each(${list}))`,
  ]);
});
