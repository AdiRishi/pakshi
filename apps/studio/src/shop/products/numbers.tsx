import { createContext, use, type ReactNode } from "react";

import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Stock } from "../data.ts";
import { useCounting, type Counting } from "../stock/use-counting.ts";
import { useStock } from "../stock/use-stock.ts";
import { words } from "./list-words.ts";

export interface Numbers {
  readonly counting: Counting;
  readonly stockOf: (variant: string) => Stock;
  /** When a number counts, for whoever is about to type one. */
  readonly why: string;
}

const NumbersContext = createContext<Numbers | undefined>(undefined);
/** The stock of the product on this page, for whoever may count it, once it is known. */
export const useNumbers = () => use(NumbersContext);

/** What counts as soon as somebody saves it, beside the draft of a product. */
export interface OwnNumbers {
  /** How many somebody has typed and not saved. */
  readonly count: number;
  readonly isWrong: boolean;
  readonly error: Error | null;
  /** What to say about them, once there are any. */
  readonly says: { readonly waiting: string; readonly save: string; readonly savedFirst: string };
  /** Whether they are saved. The page says why if they aren't. */
  readonly save: () => Promise<boolean>;
  readonly wrap: (fields: ReactNode) => ReactNode;
}

export function useProductNumbers(product: string, isInShop: boolean): OwnNumbers {
  const text = useWords(words);
  const canCount = useCan()("stock.edit");
  const counting = useCounting();
  const { stocks, isPending, failed } = useStock([product]);
  const known = new Map(stocks.map((stock) => [stock.variant, stock]));
  const count = counting.changes.length;
  const numbers: Numbers = {
    counting,
    why: isInShop ? text.countsNow : text.countsLater,
    stockOf: (variant) => known.get(variant) ?? neverCounted(product, variant),
  };
  return {
    count,
    isWrong: counting.isWrong,
    error: counting.save.error ?? failed?.error ?? null,
    says: {
      waiting: text.waiting(count),
      save: text.saveNumbers,
      savedFirst: text.savedFirst(count),
    },
    save: async () => {
      try {
        await counting.save.mutateAsync();
        return true;
      } catch {
        return false;
      }
    },
    wrap: (fields) => (
      <NumbersContext value={canCount && !isPending && !failed ? numbers : undefined}>
        {fields}
      </NumbersContext>
    ),
  };
}

const neverCounted = (product: string, variant: string): Stock => ({
  product,
  variant,
  title: "",
  options: {},
  isOnSale: false,
  isCounted: false,
  incoming: 0,
  available: 0,
  sells: 0,
  lowAt: null,
  isLow: false,
  sku: null,
  image: null,
  revision: 0,
  onShelf: 0,
  promised: 0,
  free: 0,
  held: 0,
});
