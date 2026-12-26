import { queryOptions } from "@tanstack/react-query";

import { ask, type Answer, loadPlaceForm } from "../../api.ts";

export const deliveriesQuery = ask("shop.deliveries", {});
export const zonesQuery = ask("shop.zones", {});
export type Delivery = Answer<"shop.deliveries">[number];
export type Zone = Answer<"shop.zones">[number];

/** What an address needs in a country, with its states. */
export const placeFormQuery = (country: string) =>
  queryOptions({
    queryKey: ["addresses", country],
    queryFn: () => loadPlaceForm(country),
    staleTime: Infinity,
  });
