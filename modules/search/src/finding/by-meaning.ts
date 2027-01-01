import { published } from "@repo/data/contract";
import { ask, log, Refusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { findPassages, type Passage } from "../indexing/passages.ts";
import { passageId, request, SearchIndex, searchTimeout } from "../indexing/search-index.ts";
import type { Among, Asked } from "./among.ts";
import { show } from "./show.ts";

export interface MeaningMatch {
  readonly passage: Passage;
  readonly closeness: number;
}

const pageSize = 50;
const maxPages = 3;

export const filterMatches = Effect.fnUntraced(function* (
  asked: Asked,
  language: string,
  matches: readonly MeaningMatch[],
) {
  const collection = asked.in?.[0];
  if (!asked.where || !collection) return { ids: null, hybrid: matches };
  const ids = yield* ask(published, "ids", {
    collection,
    matching: { language, where: asked.where },
  });
  const allowed = new Set(ids);
  return { ids, hybrid: matches.filter(({ passage }) => allowed.has(passage.entry)) };
});

const enough = Effect.fnUntraced(function* (
  asked: Asked,
  language: string,
  matches: readonly MeaningMatch[],
) {
  const { hybrid } = yield* filterMatches(asked, language, matches);
  if (hybrid.length < asked.limit) return false;
  const visible = yield* show(
    hybrid.map(({ passage }) => passage),
    asked,
  );
  return visible.length >= asked.limit;
}, transaction);

/** Ask again without the first entries when one long recording fills a page. */
export const matchMeaning = Effect.fn("search.meaning")(function* (
  query: string,
  language: string,
  { remote: collections, besides, mode }: Among,
  asked: Asked,
) {
  const index = yield* SearchIndex;
  const matches: MeaningMatch[] = [];
  const unavailable = new Refusal({
    code: "condition",
    message: "Semantic search is unavailable.",
    fix: "Try again later or search by words with fullText.",
  });
  if (!index) {
    if (mode === "semantic") return yield* unavailable;
    return matches;
  }
  const pages = Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + searchTimeout;
    const seen = new Set(besides);
    for (let page = 1; page <= maxPages; page++) {
      const { chunks } = yield* request("search published text", () =>
        index.instance.search(
          {
            query,
            ai_search_options: {
              retrieval: {
                retrieval_type: mode === "semantic" ? "vector" : "hybrid",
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
          },
          deadline,
        ),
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
      if (chunks.length < pageSize || seen.size === before || page === maxPages) break;
      if (matches.length >= asked.limit && (yield* enough(asked, language, matches))) break;
    }
  });
  yield* pages.pipe(
    Effect.timeout(searchTimeout),
    Effect.catchTag(["TimeoutError", "SearchFailed"], () =>
      mode === "semantic"
        ? Effect.fail(unavailable)
        : log.warning("AI Search interrupted. Returning available matches."),
    ),
  );
  return matches;
});
