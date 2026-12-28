import { queryOptions } from "@tanstack/react-query";

import { api, ask, type Answer, loadPlaceForm } from "../../api.ts";
import { useCountryName } from "../../shop/countries.ts";

export const deliveriesQuery = ask("shop.deliveries", {});
export const zonesQuery = ask("shop.zones", {});
export type Delivery = Answer<"shop.deliveries">[number];
export type Zone = Answer<"shop.zones">[number];

type Market = Answer<"pricing.markets">[number];
type MarketDeliveries = Market & { readonly deliveries: readonly Delivery[] };

/** Every market with its methods. Its name begins like the others, so a change refreshes it too. */
export const byMarketQuery = queryOptions({
  queryKey: ["shop.deliveries", "by market"],
  queryFn: async (): Promise<readonly MarketDeliveries[]> => {
    const markets = await api.call("pricing.markets", {});
    return Promise.all(
      markets.map(async (market) => ({
        ...market,
        deliveries: await api.call("shop.deliveries", { market: market.id }),
      })),
    );
  },
});

/** The one that a shop has from the start. An address leaves it out. */
const usualMarket = "default";

/** So many countries still read well as the name of a market. */
const mostNamed = 3;

/** The usual market has no name of its own, so it goes by the countries that it serves. */
export function useMarketName() {
  const countryName = useCountryName();
  return ({ id, name, countries }: Market) =>
    id === usualMarket && countries.length <= mostNamed
      ? countries.map(countryName).join(", ")
      : name;
}

/** What an address needs in a country, with its states. */
export const placeFormQuery = (country: string) =>
  queryOptions({
    queryKey: ["addresses", country],
    queryFn: () => loadPlaceForm(country),
    staleTime: Infinity,
  });
