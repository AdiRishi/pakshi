import * as Effect from "effect/Effect";

import { findPassages, type Passage } from "../index/passages.ts";
import { openIndex } from "../index/search-index.ts";
import { closestAtOnce } from "../meaning/meaning.ts";
import type { Among } from "./among.ts";

export interface MeaningMatch {
  readonly passage: Passage;
  /** From 0 to 1, where 1 means the same. */
  readonly closeness: number;
}

const mostRounds = 3;

const noMatches: readonly MeaningMatch[] = [];

/**
 * The passages that are closest to a text, from at least `entries` entries if there are so many. A
 * long talk can have more close passages than one answer holds, and then it asks again without it.
 */
export const matchMeaning = Effect.fnUntraced(
  function* (text: string, as: "question" | "passage", entries: number, among: Among) {
    const { meaning } = yield* openIndex;
    const vector = yield* meaning.vectorOf(text, as);
    const matches: MeaningMatch[] = [];
    const seen = new Set<string>();
    for (let round = 0; round < mostRounds && seen.size < entries; round += 1) {
      const closest = yield* meaning.closest(vector, {
        ...among,
        besides: [...among.besides, ...seen],
      });
      const found = yield* findPassages(closest.map(({ id }) => id));
      for (const { id, closeness } of closest) {
        const passage = found.get(id);
        // Cloudflare forgets a passage some seconds after the index does.
        if (!passage) continue;
        matches.push({ passage, closeness });
        seen.add(passage.entry);
      }
      if (closest.length < closestAtOnce) break;
    }
    return matches;
  },
  // The words are here, and still find something while Cloudflare can't answer.
  Effect.catchTag("MeaningFailed", (error) =>
    Effect.as(Effect.logWarning("Search only looks for the words", error), noMatches),
  ),
);
