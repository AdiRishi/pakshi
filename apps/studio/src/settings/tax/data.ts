import { ask, type Answer } from "../../api.ts";

export const taxPlacesQuery = ask("taxes.places", {});
/** Whether Pakshi knows its rates. */
export const taxCountryQuery = (country: string) => ask("taxes.country", { country });
export type TaxPlace = Answer<"taxes.places">["places"][number];
export type TaxKind = TaxPlace["kinds"][number];
export type TaxRate = TaxKind["later"][number];

/** The name of a place in an address, such as "CA-ON" for Ontario. */
export const placeId = ({ country, region }: Pick<TaxPlace, "country" | "region">) =>
  region ? `${country}-${region}` : country;
