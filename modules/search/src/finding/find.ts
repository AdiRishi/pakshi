import { published } from "@repo/data/contract";
import type { InputOf } from "@repo/module/contract";
import { ask, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { search } from "../contract/index.ts";
import { among, type Asked, type Among } from "./among.ts";
import { matchMeaning } from "./by-meaning.ts";
import { exactMatches, matchWords } from "./by-words.ts";
import { rank, rankAll } from "./rank.ts";
import { show } from "./show.ts";

export const discover = Effect.fn("search.discover")(function* (
  asked: Asked,
  scope: Among,
  question: string,
  mode: "related" | "exact" | "hybrid",
) {
  if (!question) return [];
  // Only the local publication check can say which candidates satisfy the field filters.
  const candidateLimit = asked.where ? Infinity : asked.limit;
  const remote = yield* Effect.forEach(
    scope.languages,
    (language) =>
      mode === "exact"
        ? Effect.succeed([])
        : matchMeaning(question, language, scope, candidateLimit),
    { concurrency: 3 },
  );
  return yield* transaction(
    Effect.gen(function* () {
      const results = [];
      for (const [index, language] of scope.languages.entries()) {
        const [collection] = scope.collections;
        const ids =
          asked.where && collection
            ? yield* ask(published, "ids", {
                collection,
                matching: { language, where: asked.where },
              })
            : null;
        const allowed = ids && new Set(ids);
        const filtered = { ...scope, ids };
        const whole = mode === "related" ? [] : yield* exactMatches(question, language, filtered);
        const matches = whole.map((passage) => ({ passage, score: 2 }));
        if (mode !== "exact") {
          const hybrid = (remote[index] ?? []).filter(
            (hit) => !allowed || allowed.has(hit.passage.entry),
          );
          const words = yield* matchWords(
            question,
            language,
            mode === "related" ? 0.1 : 0.5,
            filtered,
          );
          matches.push(...rank(hybrid, words));
        }
        results.push(matches);
      }
      return yield* show(rankAll(results), asked);
    }),
  );
});

export const find = Effect.fnUntraced(function* (asked: InputOf<typeof search, "find">) {
  const scope = yield* among(asked);
  const question = asked.words.trim();
  return yield* discover(
    asked,
    scope,
    asked.exact ? question : question.slice(0, 1000),
    asked.exact ? "exact" : "hybrid",
  );
});
