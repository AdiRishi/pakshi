import { log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { findPassages, type Passage } from "../indexing/passages.ts";
import { passageId, request, SearchIndex } from "../indexing/search-index.ts";
import type { Among } from "./among.ts";

export interface MeaningMatch {
  readonly passage: Passage;
  readonly closeness: number;
}

const pageSize = 50;
const noMatches: readonly MeaningMatch[] = [];

/** Ask again without the first entries when one long recording fills a page. */
export const matchMeaning = Effect.fn("search.hybrid")(
  function* (query: string, language: string, { collections, besides }: Among, limit: number) {
    const instance = yield* SearchIndex;
    if (!instance || !query || !collections.length) return noMatches;
    const matches: MeaningMatch[] = [];
    const seen = new Set(besides);
    for (let page = 0; page < 3; page++) {
      const { chunks } = yield* request("search published text", () =>
        instance.search({
          query,
          ai_search_options: {
            retrieval: {
              retrieval_type: "hybrid",
              max_num_results: pageSize,
              return_on_failure: false,
              filters: {
                language,
                collection: { $in: [...collections] },
                ...(seen.size && { entry: { $nin: [...seen] } }),
              },
            },
            cache: { enabled: false },
          },
        }),
      );
      const hits = chunks.flatMap(({ item, score }) => {
        const id = passageId(item.key);
        return id && score >= 0.4 ? [{ id, score }] : [];
      });
      const found = yield* findPassages(hits.map((hit) => hit.id));
      const before = seen.size;
      for (const { id, score } of hits) {
        const passage = found.get(id);
        if (
          !passage ||
          passage.language !== language ||
          !collections.includes(passage.collection) ||
          seen.has(passage.entry)
        )
          continue;
        matches.push({ passage, closeness: score });
        seen.add(passage.entry);
      }
      if (chunks.length < pageSize || seen.size === before || matches.length >= limit) break;
    }
    return matches;
  },
  Effect.timeout("2 seconds"),
  Effect.catchTag(["TimeoutError", "SearchFailed"], () =>
    Effect.as(log.warning("AI Search unavailable. Returning local matches."), noMatches),
  ),
);
