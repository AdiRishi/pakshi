import type { ListView } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { words } from "./list-words.ts";

/** What the server calls it. */
const name = "shop.stock";

/** Finds products by what is left of them. */
export function useStockFilter() {
  const text = useWords(words);
  const canCount = useCan()("stock.edit");
  const choices = [
    { value: "sold_out", label: text.someSoldOut },
    { value: "low", label: text.runningOut },
    { value: "uncounted", label: text.notCounted },
  ];
  return {
    filters: canCount
      ? [{ name, label: text.stock, kind: "choice" as const, takesOne: true, choices }]
      : [],
    whereOf: ({ [name]: value }: ListView["filters"]) => {
      const chosen = value && "choices" in value ? value.choices[0] : undefined;
      if (chosen === undefined) return {};
      return { [name]: chosen };
    },
  };
}
