import type { Ai, Vectorize } from "@cloudflare/workers-types";
import { embedding } from "@repo/definition/hosting";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import { closestAtOnce, MeaningFailed, type Meaning, type PassageToSave } from "./meaning.ts";

/** Cloudflare documents this limit for the model. */
const readAtOnce = 32;
/** A Worker can wait for six answers at a time. */
const requestsAtOnce = 6;

const ask = <A>(doing: string, request: () => Promise<A>) =>
  Effect.tryPromise({ try: request, catch: (cause) => new MeaningFailed({ doing, cause }) });

/** Workers AI turns texts into vectors, and Vectorize keeps those of the passages. */
export function cloudflareMeaning(ai: Ai, index: Vectorize): Meaning {
  const vectorsOf = Effect.fnUntraced(function* (
    input: { readonly queries: string[] } | { readonly documents: string[] },
  ) {
    const doing = "read what a text means";
    const { data } = yield* ask(doing, () => ai.run(embedding.model, input));
    return data ?? (yield* new MeaningFailed({ doing, cause: new Error("There are no vectors.") }));
  });

  return {
    vectorOf: Effect.fnUntraced(function* (text, as) {
      const [vector = []] = yield* vectorsOf(
        as === "question" ? { queries: [text] } : { documents: [text] },
      );
      return vector;
    }),
    save: Effect.fnUntraced(function* (passages) {
      const read = Effect.fnUntraced(function* (some: readonly PassageToSave[]) {
        const vectors = yield* vectorsOf({ documents: some.map(({ text }) => text) });
        return Arr.zipWith(some, vectors, ({ id, collection, entry, language }, values) => ({
          id,
          values,
          namespace: language,
          metadata: { collection, entry },
        }));
      });
      const saved = yield* Effect.forEach(Arr.chunksOf(passages, readAtOnce), read, {
        concurrency: requestsAtOnce,
      });
      yield* ask("save what passages mean", () => index.upsert(saved.flat()));
    }),
    remove: (ids) => Effect.asVoid(ask("remove passages", () => index.deleteByIds([...ids]))),
    has: (id) =>
      Effect.map(
        ask("look for a passage", () => index.getByIds([id])),
        (found) => found.length > 0,
      ),
    closest: Effect.fnUntraced(function* (vector, { language, collections, besides }) {
      const { matches } = yield* ask("compare a question with the passages", () =>
        index.query([...vector], {
          topK: closestAtOnce,
          namespace: language,
          filter: {
            collection: { $in: [...collections] },
            ...(besides.length ? { entry: { $nin: [...besides] } } : undefined),
          },
        }),
      );
      return matches.map(({ id, score }) => ({ id, closeness: score }));
    }),
  };
}
