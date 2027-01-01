import { nameOfThing } from "@repo/definition/values";
import type { SearchFound } from "@repo/ui";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useCursors } from "../lists/use-cursors.ts";
import { useMoney } from "../money/names.ts";
import { words } from "./drafts/words.ts";

export function useVariantSearch(market: string, language: string): SearchFound {
  const text = useWords(words);
  const money = useMoney();
  const readPage = useCursors();
  return async (query, options) => {
    const search = query.trim() || null;
    const result = await readPage(options, (cursor) =>
      api.call("orders.draft_choices", { market, language, search, cursor }, options),
    );
    return {
      items: result.items.map((one) => ({
        value: one.variant,
        label: nameOfThing(one),
        hint: one.price ? money(one.price) : text.unavailable,
      })),
      hasMore: result.nextCursor !== null,
    };
  };
}
