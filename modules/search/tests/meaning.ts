import * as Effect from "effect/Effect";

import type { Meaning } from "../src/runtime/index.ts";
import {
  closestAtOnce,
  MeaningFailed,
  type PassageToSave,
} from "../src/runtime/meaning/meaning.ts";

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
export function meaningInMemory() {
  const saved = new Map<string, PassageToSave>();
  let works = true;
  const ask = <A>(answer: () => A) =>
    Effect.suspend(() =>
      works
        ? Effect.sync(answer)
        : Effect.fail(new MeaningFailed({ doing: "answer", cause: new Error("Try later.") })),
    );
  const meaning: Meaning = {
    vectorOf: (text) => ask(() => vectorOf(text)),
    save: (passages) =>
      ask(() => {
        for (const passage of passages) saved.set(passage.id, passage);
      }),
    remove: (ids) =>
      ask(() => {
        for (const id of ids) saved.delete(id);
      }),
    has: (id) => ask(() => saved.has(id)),
    closest: (vector, { language, collections, besides }) =>
      ask(() =>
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
  return {
    ...meaning,
    fail: () => (works = false),
    recover: () => (works = true),
    /** Somebody deleted the index, and a deployment made an empty one. */
    loseEverything: () => saved.clear(),
  };
}
