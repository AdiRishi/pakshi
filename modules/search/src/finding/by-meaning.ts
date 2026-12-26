import { log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findPassages, type Passage } from "../indexing/passages.ts";
import { SearchIndex } from "../indexing/search-index.ts";
import { closestAtOnce, type MeaningFailed, type Vector } from "../meaning/meaning.ts";
import type { Among } from "./among.ts";

export interface MeaningMatch {
  readonly passage: Passage;
  /** From 0 to 1, where 1 means the same. */
  readonly closeness: number;
}

const mostRounds = 3;

const noMatches: readonly MeaningMatch[] = [];

/** The words are here, and still find something while Cloudflare can't answer. */
const orWordsOnly = (error: MeaningFailed) => log.warning("Search only looks for the words", error);

/** What a text means, or `null` if nobody can say now. */
export const readMeaning = Effect.fnUntraced(
  function* (text: string, as: "question" | "passage") {
    const vector: Vector | null = yield* (yield* SearchIndex).meaning.vectorOf(text, as);
    return vector;
  },
  Effect.catchTag("MeaningFailed", (error) => Effect.as(orWordsOnly(error), null)),
);

/**
 * The passages in one language that are closest to a meaning, from at least `entries` entries if
 * there are so many. A long talk can have more close passages than one answer holds, and then it asks
 * again without it.
 */
export const matchMeaning = Effect.fnUntraced(
  function* (vector: Vector | null, language: string, entries: number, among: Among) {
    if (!vector) return noMatches;
    const { meaning } = yield* SearchIndex;
    const matches: MeaningMatch[] = [];
    const seen = new Set<string>();
    for (let round = 0; round < mostRounds && seen.size < entries; round += 1) {
      const closest = yield* meaning.closest(vector, {
        language,
        collections: among.collections,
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
  Effect.catchTag("MeaningFailed", (error) => Effect.as(orWordsOnly(error), noMatches)),
);
