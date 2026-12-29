import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { createContext, use, useEffect, useState, type ReactNode } from "react";

import { ask } from "../../api.ts";
import { readItems, type Values } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import type { Stock } from "../data.ts";
import { usualMarket } from "../markets.ts";
import { useCounting, type Counting } from "../stock/use-counting.ts";
import { useStock } from "../stock/use-stock.ts";
import { useAvailability, type Market } from "./availability.ts";
import { BeforePublishing } from "./before-publishing.tsx";
import { words } from "./list-words.ts";
import { usePricing, type Pricing } from "./use-pricing.ts";
import { nameOfVariant } from "./variants.ts";
import { WhereItSells } from "./where-it-sells.tsx";

export interface Numbers {
  readonly counting: Counting;
  readonly stockOf: (variant: string) => Stock;
}

/** The market whose prices stand in the table. */
interface PriceMarket {
  readonly all: readonly Market[];
  readonly id: string;
  readonly choose: (market: string) => void;
  /** The variant whose price somebody asked for. */
  readonly wanted: PriceTarget | undefined;
}
interface PriceTarget {
  readonly market: string;
  readonly variant: string;
}

interface ProductNumbers {
  readonly market: PriceMarket;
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
  readonly says: { readonly waiting: string; readonly save: string };
  /** Whether they are saved. The page says why if they aren't. */
  readonly save: () => Promise<boolean>;
  readonly wrap: (fields: ReactNode) => ReactNode;
  /** What to know before the entry goes online, once these are saved with it. */
  readonly beforePublishing: ReactNode;
}

export function useProductNumbers(product: string, isInShop: boolean, values: Values): OwnNumbers {
  const text = useWords(words);
  const can = useCan();
  const canCount = can("stock.edit");
  const seesPrices = can("payments.read");
  const availability = useAvailability([product]);
  const { markets, variants: available } = availability;
  const { market: initial } = getRouteApi("/studio/content/$collection/$id").useSearch();
  const [chosen, setChosen] = useState(initial ?? usualMarket);
  const [wanted, setWanted] = useState<PriceTarget>();
  const market = markets.find(({ id }) => id === chosen && id !== usualMarket);
  const loadPrices = seesPrices && (chosen === usualMarket || availability.isKnown);
  const prices = useQuery({
    ...ask("shop.prices", { products: [product], ...(market && { market: market.id }) }),
    enabled: loadPrices,
  });
  const written = readItems(values.variants);
  const active = new Set(written.map(({ id }) => id));
  const pricing = usePricing(prices.data ?? [], { active, market });
  const counting = useCounting(active, pricing.count ? pricing.save.mutateAsync : undefined);
  const { stocks, isPending, failed } = useStock([product]);
  const known = new Map(stocks.map((stock) => [stock.variant, stock]));
  const count = counting.changes.length + pricing.count;
  const numbers: Numbers = {
    counting,
    stockOf: (variant) => known.get(variant) ?? neverCounted(product, variant),
  };
  const isLoaded = loadPrices && prices.isSuccess;
  useEffect(() => {
    if (!wanted || !isLoaded) return;
    const field = document.querySelector<HTMLElement>(
      `[data-price="${CSS.escape(wanted.variant)}"] input`,
    );
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }, [wanted, isLoaded]);

  const byVariant = new Map(available.map((one) => [one.variant, one]));
  const published = written.flatMap((item) => {
    const one = byVariant.get(item.id);
    return one?.isPublished ? [{ ...one, label: nameOfVariant(item) }] : [];
  });
  const planned = (availability.isKnown ? written : []).map((item) => {
    const typed = counting.changes.find(({ variant }) => variant === item.id);
    const saved = byVariant.get(item.id)?.stock.state ?? "uncounted";
    const promised = known.get(item.id)?.promised ?? 0;
    const state = !typed
      ? saved
      : typed.to === null || typed.to > promised
        ? "available"
        : "sold_out";
    return { label: nameOfVariant(item), state } as const;
  });
  const current = {
    market: { all: markets, id: market?.id ?? usualMarket, choose: setChosen, wanted },
    product,
    pricing,
    canPrice: can("prices.edit") && isLoaded,
    seesPrices: isLoaded,
    stock: canCount && !isPending && !failed ? numbers : undefined,
    why: isInShop ? text.countsNow : text.countsLater,
  };
  const isWrong = counting.isWrong || pricing.isWrong;
  return {
    count,
    isWrong,
    error:
      pricing.save.error ??
      prices.error ??
      counting.save.error ??
      failed?.error ??
      availability.error,
    says: {
      waiting: text.waiting(count),
      save: pricing.count
        ? counting.changes.length
          ? text.saveBoth
          : text.savePrices
        : text.saveNumbers,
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
    wrap: (fields) => (
      <NumbersContext value={current}>
        {isInShop && published.length > 0 && (
          <WhereItSells
            markets={markets}
            variants={published}
            added={written
              .filter(({ id }) => !byVariant.get(id)?.isPublished)
              .map((item) => nameOfVariant(item))}
            canPrice={can("prices.edit")}
            unsavedIn={pricing.count > 0 ? current.market.id : undefined}
            onSetPrice={(id, variant) => {
              setChosen(id);
              setWanted({ market: id, variant });
            }}
          />
        )}
        {fields}
      </NumbersContext>
    ),
    beforePublishing: (
      <>
        {count > 0 && <p>{text.savedFirst(count)}</p>}
        <BeforePublishing planned={planned} />
      </>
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
