import type { InputOf } from "@repo/module/contract";
import { releaseIdentity, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { search } from "../contract/index.ts";
import type { Passage } from "../indexing/passages.ts";
import { among, type Asked, type Among } from "./among.ts";
import { filterMatches, matchMeaning } from "./by-meaning.ts";
import { exactMatches, matchWords } from "./by-words.ts";
import { rank, rankAll } from "./rank.ts";
import { show } from "./show.ts";

export const discover = Effect.fn("search.discover")(function* (
  asked: Asked,
  scope: Among,
  text: { local: string; meaning: string },
) {
  const local = scope.mode === "semantic" ? "" : text.local;
  const meaning = scope.remote.length ? text.meaning : "";
  if (!scope.collections.length || (!local && !meaning)) return [];
  const related = scope.besides.length > 0;
  const remote = yield* Effect.forEach(
    scope.languages,
    (language) => (meaning ? matchMeaning(meaning, language, scope, asked) : Effect.succeed([])),
    { concurrency: 3 },
  );
  return yield* transaction(
    Effect.gen(function* () {
      if (meaning && (yield* releaseIdentity("live"))?.number !== scope.live.number) return [];
      const localMatch = (passage: Passage) => {
        const choice = scope.fields[passage.collection]?.[passage.field];
        return choice && choice !== "semantic";
      };
      const results = [];
      for (const [index, language] of scope.languages.entries()) {
        const { ids, hybrid } = yield* filterMatches(asked, language, remote[index] ?? []);
        const filtered = { ...scope, ids };
        const whole = related || !local ? [] : yield* exactMatches(local, language, filtered);
        const matches = whole.filter(localMatch).map((passage) => ({ passage, score: 2 }));
        if (scope.mode !== "exact") {
          const words = !local
            ? []
            : yield* matchWords(local, language, related ? 0.1 : 0.5, filtered);
          matches.push(
            ...rank(
              hybrid,
              words.filter(({ passage }) => localMatch(passage)),
            ),
          );
        }
        results.push(matches);
      }
      return yield* show(rankAll(results), asked, scope);
    }),
  );
});

export const find = Effect.fnUntraced(function* (asked: InputOf<typeof search, "find">) {
  const scope = yield* among(asked);
  const question = asked.words.trim();
  const text = scope.mode === "exact" ? question : question.slice(0, 1000);
  return yield* discover(asked, scope, { local: text, meaning: text });
});
