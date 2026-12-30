import { euCountries } from "@repo/addresses";

import type { Collects } from "./data.ts";

export interface Registrations {
  readonly places: readonly Collects[];
  readonly oneStopShop: boolean;
  /** A saved home or an explicit answer in this draft. Absence of a row elsewhere is unanswered. */
  readonly answered: readonly string[];
}

export const everywhereIn = (country: string): Collects => ({
  place: country,
  ratesOf: { country, region: "" },
  goodsUpTo: null,
  taxNumber: null,
});

export function answerAt(home: string, { places, answered }: Registrations) {
  if (places.some((row) => row.place === home)) return "yes";
  return answered.includes(home) ? "no" : null;
}

export function changeRegistrations(
  home: string,
  current: Registrations,
  choice: "yes" | "no" | readonly Collects[],
): Registrations {
  const { places, answered } = current;
  if (choice === "yes") return { ...current, places: [...places, everywhereIn(home)] };

  // Removing the country row by hand also counts as No.
  const next = choice === "no" ? places.filter((row) => row.place !== home) : choice;
  const removed =
    places.some((row) => row.place === home) && !next.some((row) => row.place === home);
  return {
    ...current,
    places: next,
    answered:
      (choice === "no" || removed) && !answered.includes(home) ? [...answered, home] : answered,
  };
}

const isDefaultRegistration = ({ place, ratesOf, goodsUpTo, taxNumber }: Collects) =>
  ratesOf.country === place && ratesOf.region === "" && goodsUpTo === null && taxNumber === null;

const otherMembers = (home: string) => euCountries.filter((country) => country !== home);

/** The issuer stores individual registrations, even for countries covered by the EU switch. */
export function editRegistrations(
  home: string,
  all: readonly Collects[],
  answered: readonly string[],
): Registrations {
  const members = otherMembers(home);
  const covered = new Set(all.map(({ place }) => place));
  const oneStopShop =
    euCountries.includes(home) && members.every((country) => covered.has(country));
  if (!oneStopShop) return { places: all, oneStopShop, answered };
  const places = all.filter((row) => !members.includes(row.place) || !isDefaultRegistration(row));
  return { places, oneStopShop: places.length < all.length, answered };
}

export function expandRegistrations(home: string, { places, oneStopShop }: Registrations) {
  if (!oneStopShop) return places;
  const covered = new Set(places.map(({ place }) => place));
  const missing = otherMembers(home).filter((country) => !covered.has(country));
  return [...places, ...missing.map(everywhereIn)];
}
