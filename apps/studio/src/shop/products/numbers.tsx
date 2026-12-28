import { useQuery } from "@tanstack/react-query";
import { createContext, use, type ReactNode } from "react";

import { ask } from "../../api.ts";
import { readItems, type Values } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Stock } from "../data.ts";
import { useCounting, type Counting } from "../stock/use-counting.ts";
import { useStock } from "../stock/use-stock.ts";
import { words } from "./list-words.ts";
import { usePricing, type Pricing } from "./use-pricing.ts";

export interface Numbers {
  readonly counting: Counting;
  readonly stockOf: (variant: string) => Stock;
}

interface ProductNumbers {
  readonly product: string;
  readonly stock: Numbers | undefined;
  readonly pricing: Pricing;
  readonly canPrice: boolean;
  readonly seesPrices: boolean;
  readonly why: string;
}
const NumbersContext = createContext<ProductNumbers | null>(null);
export const useNumbers = () => {
  const numbers = use(NumbersContext);
  if (!numbers) throw new Error("A product needs its prices and stock.");
  return numbers;
};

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

export function useProductNumbers(product: string, isInShop: boolean, values: Values): OwnNumbers {
  const text = useWords(words);
  const can = useCan();
  const canCount = can("stock.edit");
  const seesPrices = can("payments.read");
  const prices = useQuery({ ...ask("shop.prices", { products: [product] }), enabled: seesPrices });
  const active = new Set(readItems(values.variants).map(({ id }) => id));
  const pricing = usePricing(prices.data ?? [], active);
  const counting = useCounting(pricing.count ? pricing.save.mutateAsync : undefined);
  const { stocks, isPending, failed } = useStock([product]);
  const known = new Map(stocks.map((stock) => [stock.variant, stock]));
  const count = counting.changes.length + pricing.count;
  const numbers: Numbers = {
    counting,
    stockOf: (variant) => known.get(variant) ?? neverCounted(product, variant),
  };
  const current = {
    product,
    pricing,
    canPrice: can("prices.edit") && prices.isSuccess,
    seesPrices: seesPrices && prices.isSuccess,
    stock: canCount && !isPending && !failed ? numbers : undefined,
    why: isInShop ? text.countsNow : text.countsLater,
  };
  const isWrong = counting.isWrong || pricing.isWrong;
  return {
    count,
    isWrong,
    error: pricing.save.error ?? prices.error ?? counting.save.error ?? failed?.error ?? null,
    says: {
      waiting: text.waiting(count),
      save: pricing.count
        ? counting.changes.length
          ? text.saveBoth
          : text.savePrices
        : text.saveNumbers,
      savedFirst: text.savedFirst(count),
    },
    save: async () => {
      if (isWrong) return false;
      try {
        if (counting.changes.length) await counting.save.mutateAsync();
        else if (pricing.count) await pricing.save.mutateAsync(undefined);
        return true;
      } catch {
        return false;
      }
    },
    wrap: (fields) => <NumbersContext value={current}>{fields}</NumbersContext>,
  };
}

const neverCounted = (product: string, variant: string): Stock => ({
  product,
  variant,
  title: "",
  options: {},
  isOnSale: false,
  isCounted: false,
  components: [{ item: variant, units: 1 }],
  incoming: 0,
  available: 0,
  sellable: 0,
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
