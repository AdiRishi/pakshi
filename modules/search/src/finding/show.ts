import { published } from "@repo/data/contract";
import { searchFields } from "@repo/definition";
import { ask } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";

import type { Found } from "../contract/index.ts";
import type { Passage } from "../indexing/passages.ts";
import { currentPassages } from "../indexing/update.ts";
import type { Asked, Among } from "./among.ts";

/** Re-read in the caller's scope after retrieval, including rights to private fields and current cue times. */
export const show = Effect.fnUntraced(function* (
  ranked: readonly Passage[],
  { limit, currency }: Pick<Asked, "limit" | "currency">,
  scope: Among,
) {
  const results: Found[] = [];
  const seen = new Set<string>();
  for (const batch of Arr.chunksOf(ranked, limit + 5)) {
    const valid = new Map<string, Found>();
    for (const passages of Map.groupBy(batch, (p) =>
      JSON.stringify([p.collection, p.language]),
    ).values()) {
      const [first] = passages;
      if (!first) continue;
      const { collection, language } = first;
      const ids = [...new Set(passages.map((p) => p.entry))];
      const now = yield* currentPassages(
        collection,
        ids,
        language,
        searchFields(scope.live.definition, collection),
      );
      const entries = yield* ask(published, "read", { collection, ids, language, currency });
      for (const { id } of passages) {
        const match = now.get(id);
        if (!match) continue;
        const entry = entries[match.entry];
        if (entry)
          valid.set(id, {
            collection,
            language,
            entry,
            passage: { field: match.field, at: match.at, text: match.private ? null : match.text },
          });
      }
    }
    for (const { id, collection, entry } of batch) {
      const found = valid.get(id);
      const key = JSON.stringify([collection, entry]);
      if (!found || seen.has(key)) continue;
      seen.add(key);
      results.push(found);
      if (results.length === limit) return results;
    }
  }
  return results;
});
