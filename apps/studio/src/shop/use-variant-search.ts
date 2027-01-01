import { nameOfThing } from "@repo/definition/values";
import type { SearchFound } from "@repo/ui";
import { useRef } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useMoney } from "../money/names.ts";
import { words } from "./drafts/words.ts";

export function useVariantSearch(market: string, language: string): SearchFound {
  const text = useWords(words);
  const money = useMoney();
  const cursors = useRef(new Map<number, string | null>());
  return async (query, { signal, page }) => {
    const result = await api.call(
      "orders.draft_choices",
      {
        market,
        language,
        search: query.trim() || null,
        cursor: cursors.current.get(page) ?? null,
      },
      { signal },
    );
    if (!signal.aborted) cursors.current.set(page + 1, result.nextCursor);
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
