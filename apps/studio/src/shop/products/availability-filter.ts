import type { ListView } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useMarketName } from "../markets.ts";
import { words } from "./availability-words.ts";
import { useAvailability } from "./availability.ts";

/** What the server calls it. */
const name = "shop.availability";

const unpriced = (market: string) => `unpriced:${market}`;

export const unpricedProducts = (market: string) => ({
  filters: { [name]: { choices: [unpriced(market)] } },
});

export const availabilityIn = (filters: ListView["filters"]) => {
  const value = filters[name];
  const chosen = value && "choices" in value ? value.choices[0] : undefined;
  if (chosen === undefined) return undefined;
  const at = chosen.indexOf(":");
  const is = at < 0 ? chosen : chosen.slice(0, at);
  const market = at < 0 ? undefined : chosen.slice(at + 1);
  if (is === "unpriced" && market) return { is, market } as const;
  if (is === "buyable" || is === "blocked")
    return { is, ...(market !== undefined && { market }) } as const;
  return undefined;
};

/** Finds products by what buyers can do, in one market or in any of them. */
export function useAvailabilityFilter() {
  const text = useWords(words);
  const marketName = useMarketName();
  const { markets } = useAvailability([]);
  const choices = [
    { value: "buyable", label: text.buyable },
    { value: "blocked", label: text.blocked },
    ...(markets.length > 1
      ? markets.flatMap((market) => [
          { value: `buyable:${market.id}`, label: text.buyableIn(marketName(market)) },
          { value: `blocked:${market.id}`, label: text.blockedIn(marketName(market)) },
        ])
      : []),
    ...markets.map((market) => ({
      value: unpriced(market.id),
      label: text.unpricedIn(marketName(market)),
    })),
  ];
  const listOf = (id: "buyable" | "blocked", title: string, why: string) => ({
    id,
    name: text[id],
    view: { filters: { [name]: { choices: [id] } } },
    empty: { title, text: why },
  });
  return {
    filters: [{ name, label: text.filter, kind: "choice" as const, takesOne: true, choices }],
    lists: [
      listOf("buyable", text.buyableNone, text.buyableNoneWhy),
      listOf("blocked", text.blockedNone, text.blockedNoneWhy),
    ],
    whereOf: (filters: ListView["filters"]) => {
      const wanted = availabilityIn(filters);
      return wanted ? { [name]: wanted } : {};
    },
  };
}
