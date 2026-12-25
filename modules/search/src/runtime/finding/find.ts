import * as Effect from "effect/Effect";

import { wordsOf } from "../text/words.ts";
import { among, type Asked } from "./among.ts";
import { matchMeaning } from "./by-meaning.ts";
import { matchWords } from "./by-words.ts";
import { rank } from "./rank.ts";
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
  const found = yield* Effect.all(
    [
      matchMeaning(question, "question", asked.limit + inReserve, where),
      matchWords(wordsOf(question, where.language), leastShare, where),
    ],
    { concurrency: 2 },
  );
  return yield* show(rank(...found), where, asked.limit);
});
