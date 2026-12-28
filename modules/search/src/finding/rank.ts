import type { Passage } from "../indexing/passages.ts";
import type { MeaningMatch } from "./by-meaning.ts";
import type { WordMatch } from "./by-words.ts";

export interface Ranked {
  readonly passage: Passage;
  readonly score: number;
}

/** One ranking of the passages in some languages, the best first. */
export const rankAll = (inEach: readonly (readonly Ranked[])[]) =>
  inEach
    .flat()
    .toSorted((a, b) => b.score - a.score)
    .map(({ passage }) => passage);

/** Scores the passages in one language from both. */
export function rank(
  byMeaning: readonly MeaningMatch[],
  byWords: readonly WordMatch[],
): readonly Ranked[] {
  const ranked = new Map(
    byWords.map(({ passage, share }) => [passage.id, { passage, score: share }]),
  );
  for (const { passage, closeness } of byMeaning) {
    const lexical = ranked.get(passage.id);
    ranked.set(passage.id, {
      passage,
      score: Math.max(closeness, lexical?.score ?? 0) + (lexical ? 0.1 : 0),
    });
  }
  return [...ranked.values()];
}
