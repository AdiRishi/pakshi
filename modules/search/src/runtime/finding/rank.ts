import type { Passage } from "../index/passages.ts";
import type { MeaningMatch } from "./by-meaning.ts";
import type { WordMatch } from "./by-words.ts";

/*
 * These two were measured with questions about an archive of talks and about a village's website, in
 * four languages. Below this closeness are mostly answers to something else. The words count for
 * just enough that a name finds its entry, and more would put worse answers to a question first.
 */
const closeEnough = 0.35;
const wordsCount = 0.1;

/** One ranking of entries from both, each with its best passage. */
export function rank(byMeaning: readonly MeaningMatch[], byWords: readonly WordMatch[]) {
  const shares = new Map(byWords.map(({ passage, share }) => [passage.id, share]));
  const known = new Set(byMeaning.map(({ passage }) => passage.id));
  // What only has the words is at most as close as the last one that Cloudflare gave.
  const furthest = byMeaning.at(-1)?.closeness ?? 0;
  const scored = [
    ...byMeaning
      .filter(({ passage, closeness }) => closeness >= closeEnough || shares.has(passage.id))
      .map(({ passage, closeness }) => ({
        passage,
        score: closeness + wordsCount * (shares.get(passage.id) ?? 0),
      })),
    ...byWords
      .filter(({ passage }) => !known.has(passage.id))
      .map(({ passage, share }) => ({ passage, score: furthest + wordsCount * share })),
  ].toSorted((a, b) => b.score - a.score);

  const best = new Map<string, Passage>();
  for (const { passage } of scored) {
    const entry = `${passage.collection}/${passage.entry}`;
    if (!best.has(entry)) best.set(entry, passage);
  }
  return [...best.values()];
}
