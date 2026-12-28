import type { ListView } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import { useMarketName } from "../markets.ts";
import { words } from "./availability-words.ts";
import { useAvailability } from "./availability.ts";

/** What the server calls it. */
const name = "shop.availability";

const blocked = (market?: string) => (market === undefined ? "blocked" : `blocked:${market}`);

export const blockedProducts = (market?: string) => ({
  filters: { [name]: { choices: [blocked(market)] } },
});

const read = (filters: ListView["filters"]) => {
  const value = filters[name];
  const chosen = value && "choices" in value ? value.choices[0] : undefined;
  if (chosen === undefined) return undefined;
  const at = chosen.indexOf(":");
  const is = at < 0 ? chosen : chosen.slice(0, at);
  const market = at < 0 ? undefined : chosen.slice(at + 1);
  return is === "buyable" || is === "blocked"
    ? { is, ...(market !== undefined && { market }) }
    : undefined;
};

/** The market that a list is about, if somebody chose one. */
export const marketIn = (filters: ListView["filters"]) => read(filters)?.market;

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
          { value: blocked(market.id), label: text.blockedIn(marketName(market)) },
        ])
      : []),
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
      const wanted = read(filters);
      return wanted ? { [name]: wanted } : {};
    },
  };
}
