import type { Passage } from "../indexing/passages.ts";
import type { MeaningMatch } from "./by-meaning.ts";
import type { WordMatch } from "./by-words.ts";

/*
 * These two were measured with questions about an archive of talks and about a village's website, in
 * four languages. Below this closeness are mostly answers to something else. The words count for
 * just enough that a name finds its entry, and more would put worse answers to a question first.
 */
const closeEnough = 0.35;
const wordsCount = 0.1;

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
  const shares = new Map(byWords.map(({ passage, share }) => [passage.id, share]));
  const known = new Set(byMeaning.map(({ passage }) => passage.id));
  // What only has the words is at most as close as the last one that Cloudflare gave.
  const furthest = byMeaning.at(-1)?.closeness ?? 0;
  return [
    ...byMeaning
      .filter(({ passage, closeness }) => closeness >= closeEnough || shares.has(passage.id))
      .map(({ passage, closeness }) => ({
        passage,
        score: closeness + wordsCount * (shares.get(passage.id) ?? 0),
      })),
    ...byWords
      .filter(({ passage }) => !known.has(passage.id))
      .map(({ passage, share }) => ({ passage, score: furthest + wordsCount * share })),
  ];
}
