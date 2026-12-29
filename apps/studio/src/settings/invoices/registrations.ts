import { euCountries } from "@repo/addresses";

import type { Collects } from "./data.ts";

export interface Registrations {
  readonly places: readonly Collects[];
  readonly oneStopShop: boolean;
}

export const everywhereIn = (country: string): Collects => ({
  place: country,
  ratesOf: { country, region: "" },
  goodsUpTo: null,
  taxNumber: null,
});

export const isDefaultRegistration = ({ place, ratesOf, goodsUpTo, taxNumber }: Collects) =>
  ratesOf.country === place && ratesOf.region === "" && goodsUpTo === null && taxNumber === null;

const otherMembers = (home: string) => euCountries.filter((country) => country !== home);

/** The issuer stores individual registrations, even for countries covered by the EU switch. */
export function editRegistrations(home: string, all: readonly Collects[]): Registrations {
  const members = otherMembers(home);
  const covered = new Set(all.map(({ place }) => place));
  const oneStopShop =
    euCountries.includes(home) && members.every((country) => covered.has(country));
  if (!oneStopShop) return { places: all, oneStopShop };
  const places = all.filter((row) => !members.includes(row.place) || !isDefaultRegistration(row));
  return { places, oneStopShop: places.length < all.length };
}

export function expandRegistrations(home: string, { places, oneStopShop }: Registrations) {
  if (!oneStopShop) return places;
  const covered = new Set(places.map(({ place }) => place));
  const missing = otherMembers(home).filter((country) => !covered.has(country));
  return [...places, ...missing.map(everywhereIn)];
}
