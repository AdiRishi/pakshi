import * as Effect from "effect/Effect";

import { among, type Asked } from "./among.ts";
import { matchMeaning, readMeaning } from "./by-meaning.ts";
import { matchWords } from "./by-words.ts";
import { rank, rankAll } from "./rank.ts";
import { inReserve, show } from "./show.ts";

/** What is longer isn't a question, and the model reads only so much. */
const longestQuestion = 1000;
/** Fewer words of a question, such as "what is the", say nothing. */
const leastShare = 0.5;

/** The entries that answer a question or have its words. */
export const find = Effect.fnUntraced(function* (asked: Asked & { readonly words: string }) {
  const where = yield* among(asked);
  const question = asked.words.trim().slice(0, longestQuestion);
  if (!question) return [];
  // All languages wait for the same one, while the words are looked up.
  const vector = yield* Effect.cached(readMeaning(question, "question"));
  const found = yield* Effect.forEach(
    where.languages,
    (language) =>
      Effect.zipWith(
        Effect.flatMap(vector, (known) =>
          matchMeaning(known, language, asked.limit + inReserve, where),
        ),
        matchWords(question, language, leastShare, where),
        rank,
        { concurrent: true },
      ),
    { concurrency: "unbounded" },
  );
  return yield* show(rankAll(found), asked.limit);
});
