import * as Effect from "effect/Effect";

import type { Meaning } from "../src/runtime/index.ts";
import { closestAtOnce, type PassageToSave } from "../src/runtime/meaning/meaning.ts";

/** Words that mean the same here. A text is about each group that it has a word of. */
const groups = [
  ["release", "forgive", "let go"],
  ["anger", "furious", "rage"],
  ["water", "rain", "pluie", "eau"],
  ["sleep", "tired", "bed"],
];

const vectorOf = (text: string) =>
  groups.map((words) => Number(words.some((word) => text.toLowerCase().includes(word))));
/** What is about none of the groups is close to nothing. */
const closeness = (a: readonly number[], b: readonly number[]) => {
  const product = a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0);
  return product / (Math.hypot(...a) * Math.hypot(...b) || 1);
};

/** Stands in for Workers AI and Vectorize. It follows their limits, and is never late. */
export function meaningInMemory(): Meaning {
  const saved = new Map<string, PassageToSave>();
  return {
    vectorOf: (text) => Effect.succeed(vectorOf(text)),
    save: (passages) =>
      Effect.sync(() => {
        for (const passage of passages) saved.set(passage.id, passage);
      }),
    remove: (ids) =>
      Effect.sync(() => {
        for (const id of ids) saved.delete(id);
      }),
    closest: (vector, { language, collections, besides }) =>
      Effect.sync(() =>
        [...saved.values()]
          .filter(
            (passage) =>
              passage.language === language &&
              collections.includes(passage.collection) &&
              !besides.includes(passage.entry),
          )
          .map(({ id, text }) => ({ id, closeness: closeness(vector, vectorOf(text)) }))
          .toSorted((a, b) => b.closeness - a.closeness)
          .slice(0, closestAtOnce),
      ),
  };
}
