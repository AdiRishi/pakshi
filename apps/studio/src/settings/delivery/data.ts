import { queryOptions, useQuery } from "@tanstack/react-query";

import { api, ask, type Answer, loadPlaceForm } from "../../api.ts";
import { useSite } from "../../shell/site.ts";
import { useCountryName } from "../../shop/countries.ts";
import { couriersQuery } from "../../shop/couriers/data.ts";

/** The methods of the usual market. */
export const deliveriesQuery = ask("shop.deliveries", {});
export const zonesQuery = ask("shop.zones", {});
export const marketsQuery = ask("pricing.markets", {});
const locationsQuery = ask("stock.locations", {});
export type Delivery = Answer<"shop.deliveries">[number];
export type Zone = Answer<"shop.zones">[number];
export type Location = Answer<"stock.locations">[number];
export type Market = Answer<"pricing.markets">[number];
export type MarketDeliveries = Market & { readonly deliveries: readonly Delivery[] };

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
export const usualMarket = "default";
export const inMarket = ({ id }: Pick<Market, "id">) => (id === usualMarket ? {} : { market: id });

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

/** Where parcels leave from, and who takes them. Empty while it loads. */
export function useShipping() {
  const { shop } = useSite();
  const { data: locations = [] } = useQuery(locationsQuery);
  const { data: couriers } = useQuery({
    ...couriersQuery,
    enabled: Boolean(shop?.hasCouriers),
  });
  return { locations, couriers };
}
