import { math } from "@repo/definition/numbers/site";

import type { Answer } from "../../api.ts";

export type PriceList = Answer<"pricing.lists">[number];
export type Promotion = Answer<"pricing.promotions">["items"][number];

interface Period {
  readonly from: number | null;
  readonly until: number | null;
}

/** Whether both count at some moment. An end is no longer a part of its period. */
export const isTogether = (one: Period, other: Period) =>
  (one.from ?? -Infinity) < (other.until ?? Infinity) &&
  (other.from ?? -Infinity) < (one.until ?? Infinity);

export type ListState = "active" | "scheduled" | "ended" | "empty";

export function stateOfList({ from, until, prices }: PriceList, now: number): ListState {
  if (until !== null && until <= now) return "ended";
  if (!prices.length) return "empty";
  return from !== null && from > now ? "scheduled" : "active";
}

/** Lists of the same market that can count together with this one, with how many variants both have. */
export function listsBeside(list: PriceList, all: readonly PriceList[], now: number) {
  const variants = new Set(list.prices.map(({ variant }) => variant));
  return all.flatMap((other) => {
    if (other.id === list.id || other.market !== list.market) return [];
    if (!isTogether(list, other) || stateOfList(other, now) === "ended") return [];
    const shared = other.prices.filter(({ variant }) => variants.has(variant)).length;
    return shared ? [{ list: other, shared }] : [];
  });
}

/**
 * What a member of a group pays for a variant at a moment. As in the shop, the lowest list that they
 * qualify for wins, and only if it is below the regular price.
 */
export function priceAt(
  variant: string,
  regular: number,
  {
    lists,
    group,
    at,
  }: {
    readonly lists: readonly PriceList[];
    readonly group: string | null;
    readonly at: number;
  },
) {
  const [best] = lists
    .filter((list) => isTogether(list, { from: at, until: at + 1 }))
    .filter((list) => list.group === null || list.group === group)
    .flatMap((list) => {
      const own = list.prices.find((one) => one.variant === variant);
      return own ? [{ list, price: own.price.$money[0] }] : [];
    })
    .filter(({ price }) => price < regular)
    .toSorted((one, other) => one.price - other.price || (one.list.id < other.list.id ? -1 : 1));
  return best ?? { list: null, price: regular };
}

/** What a code takes off things that cost this much. Half a unit is rounded up. */
export const discountOn = (
  subtotal: number,
  takes: { readonly percent: number } | { readonly amount: number },
) =>
  "percent" in takes ? math.partOf(subtotal, takes.percent, 100) : Math.min(subtotal, takes.amount);

/** How many percent a price is below another one. */
export const percentBelow = (price: number, regular: number) =>
  regular > 0 ? math.proportion(100, regular - price, regular, "half-up") : 0;

/** The price that is so many percent below another one. */
export const reducedBy = (percent: number, regular: number) =>
  math.exact(regular).minus(discountOn(regular, { percent })).units;
