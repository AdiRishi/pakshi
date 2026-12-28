import { useQuery } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";
import { followsSales } from "../data.ts";

type Answered = Answer<"catalogue.availability">;
export type Market = Answered["markets"][number];
export type Availability = Answered["variants"][number];
type StockState = Availability["stock"]["state"];
export type Shortage = Exclude<StockState, "available">;

/** Every market of the shop, and what buyers can get of these products. */
export function useAvailability(products: readonly string[]) {
  const { data, error } = useQuery({
    ...ask("catalogue.availability", { products }),
    ...followsSales,
  });
  return {
    markets: data?.markets ?? [],
    variants: data?.variants ?? [],
    isKnown: data !== undefined,
    error: data ? null : error,
  };
}

type Seen = Pick<Availability, "isPublished" | "pricedIn" | "stock" | "buyableIn">;

export type ForBuyers =
  | { readonly kind: "unpublished" }
  /** Some variants sell in some of the markets. */
  | {
      readonly kind: "buyable";
      readonly variants: number;
      readonly of: number;
      /** Buyers in these see no price, whatever there is on the shelf. */
      readonly unpriced: readonly Market[];
    }
  /** `item` is the stock item to look at, if a single one is in the way. */
  | {
      readonly kind: "blocked";
      readonly by: Shortage | "unpriced" | "several";
      /** No variant has a price in any of the markets, so stock alone doesn't help. */
      readonly isUnpriced: boolean;
      readonly item: string | null;
    };

/** What buyers in these markets can do with a product. */
export function forBuyers(all: readonly Seen[], markets: readonly Market[]): ForBuyers {
  const variants = all.filter(({ isPublished }) => isPublished);
  if (!variants.length) return { kind: "unpublished" };
  const isHere = (ids: readonly string[]) => markets.some(({ id }) => ids.includes(id));
  const buyable = variants.filter(({ buyableIn }) => isHere(buyableIn));
  if (buyable.length)
    return {
      kind: "buyable",
      variants: buyable.length,
      of: variants.length,
      unpriced: markets.filter(({ id }) => !variants.some(({ pricedIn }) => pricedIn.includes(id))),
    };
  const unpriced = variants.filter(({ pricedIn }) => !isHere(pricedIn));
  const isUnpriced = unpriced.length === variants.length;
  const reasons = new Set(
    variants.map(({ stock }) => (stock.state === "available" ? "unpriced" : stock.state)),
  );
  const items = new Set(
    variants.flatMap(({ stock }) => (stock.state === "available" ? [] : stock.item)),
  );
  const [by = "several"] = reasons;
  const isMixed = reasons.size > 1 || (unpriced.length > 0 && !isUnpriced);
  const [item = null, ...more] = items;
  return {
    kind: "blocked",
    by: isMixed ? "several" : by,
    isUnpriced,
    item: isMixed || more.length ? null : item,
  };
}
