import { Database, isOneOf, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { passageColumns, Passage } from "../indexing/passages.ts";
import { wordsOf } from "../text/words.ts";
import type { Among } from "./among.ts";

export interface WordMatch {
  readonly passage: Passage;
  /** How many of the words it has, from 0 to 1. Rare words count for more. */
  readonly share: number;
}

const mostEntries = 50;

const readLast = rowsOf(Schema.Struct({ number: Schema.NullOr(Schema.Int) }));
const readCounts = rowsOf(Schema.Struct({ term: Schema.String, doc: Schema.Int }));
const readMatches = rowsOf(Schema.Struct({ ...Passage.fields, words: Schema.String }));

/** How much each word says. One that most passages have says little, in any language. */
const weigh = Effect.fnUntraced(function* (words: readonly string[]) {
  const { sql } = yield* Database;
  // Close enough to how many there are, and it reads one row instead of all.
  const [last] = yield* readLast(sql`SELECT max(number) AS number FROM passages`);
  const counts = yield* readCounts(sql`SELECT term, doc FROM passage_word_counts
    WHERE ${isOneOf(sql, "term", words)}`);
  const known = new Map(counts.map(({ term, doc }) => [term, doc]));
  return new Map(
    words.map((word) => [word, Math.log(1 + (last?.number ?? 0) / (known.get(word) ?? 1))]),
  );
});

/**
 * The best passage of each entry in one language that has at least this share of the words of a text.
 * Meaning alone doesn't find a name or a part number.
 */
export const matchWords = Effect.fnUntraced(function* (
  text: string,
  language: string,
  leastShare: number,
  { collections, besides }: Among,
) {
  const { sql } = yield* Database;
  const weights = [...(yield* weigh([...new Set(wordsOf(text, language))]))].toSorted(
    ([, a], [, b]) => b - a,
  );
  const whole = weights.reduce((sum, [, weight]) => sum + weight, 0);
  let looked = 0;
  // A passage with none of these can't have the least share, so the others needn't be looked up.
  const telling = weights.filter(([, weight]) => {
    const isNeeded = looked <= whole * (1 - leastShare);
    looked += weight;
    return isNeeded;
  });
  if (!telling.length) return [];

  const rows = yield* readMatches(
    sql.unsafe(
      // SQLite would walk through all passages first. CROSS JOIN keeps the order that is written here.
      `WITH found AS MATERIALIZED (SELECT rowid, rank FROM passage_words WHERE passage_words MATCH ?),
      best AS (SELECT p.number, min(found.rank) AS rank FROM found
        CROSS JOIN passages p ON p.number = found.rowid
        WHERE p.language = ? AND p.collection IN (SELECT value FROM json_each(?))
          AND p.entry NOT IN (SELECT value FROM json_each(?))
        GROUP BY p.collection, p.entry ORDER BY rank LIMIT ${mostEntries})
      SELECT ${passageColumns}, w.words FROM best
        CROSS JOIN passages p USING (number)
        CROSS JOIN passage_words w ON w.rowid = number ORDER BY best.rank`,
      [
        telling.map(([word]) => `"${word.replaceAll('"', "")}"`).join(" OR "),
        language,
        JSON.stringify(collections),
        JSON.stringify(besides),
      ],
    ),
  );
  return rows.flatMap(({ words: text, ...passage }): readonly WordMatch[] => {
    const has = new Set(text.split(" "));
    const share =
      weights.reduce((sum, [word, weight]) => sum + (has.has(word) ? weight : 0), 0) / whole;
    return share >= leastShare ? [{ passage, share }] : [];
  });
});
