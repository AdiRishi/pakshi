import { useQuery } from "@tanstack/react-query";

import { ask, type Answer } from "../../api.ts";
import { marketsQuery } from "../delivery/data.ts";

export const taxPlacesQuery = ask("taxes.places", {});
/** Whether Pakshi knows its rates. */
export const taxCountryQuery = (country: string) => ask("taxes.country", { country });
export type TaxPlace = Answer<"taxes.places">["places"][number];
export type TaxKind = TaxPlace["kinds"][number];
export type TaxRate = TaxKind["later"][number];

/** The tax calculators in the site's code, and which one works out the tax of each country. */
export const taxProvidersQuery = ask("taxes.providers", {});
export type TaxProviders = Answer<"taxes.providers">;

/** The calculators that work out tax now, each with its countries. One that left the code has only its ID. */
export function calculatorsInUse({ providers, countries }: TaxProviders) {
  const chosen = countries.flatMap(({ country, provider, registered }) =>
    provider !== null && registered ? [{ id: provider, country }] : [],
  );
  return [...Map.groupBy(chosen, ({ id }) => id)].map(([id, all]) => {
    const calculator = providers.find((one) => one.id === id);
    return {
      id,
      calculator,
      countries: all.map(({ country }) => country),
      /** Nobody can order in its countries until staff do something. */
      isStuck: !calculator || calculator.state === "missing" || calculator.state === "refused",
    };
  });
}

/** The name of a place in an address, such as "CA-ON" for Ontario. */
export const placeId = ({ country, region }: Pick<TaxPlace, "country" | "region">) =>
  region ? `${country}-${region}` : country;

/** The currencies in which buyers pay there, that of the usual market first. */
export function useCurrenciesIn({ country }: Pick<TaxPlace, "country">) {
  const { data: markets = [] } = useQuery(marketsQuery);
  const selling = markets.filter(({ countries }) => countries.includes(country));
  return [...new Set((selling.length ? selling : markets).map(({ currency }) => currency))];
}

/** The rate with a limit in another currency than buyers pay in. The shop can't work out their tax. */
export const otherCurrencies = ({ now }: TaxKind, currencies: readonly string[]) =>
  now?.cheaper ? currencies.filter((one) => one !== now.cheaper?.upTo.$money[1]) : [];
