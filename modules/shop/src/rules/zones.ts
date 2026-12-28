import { isAmong } from "./postcodes.ts";

/** Some places that staff named once, such as "Highlands and islands". */
export interface Zone {
  readonly countries: readonly string[];
  /** Codes of the states of its only country, and its postcodes. Without both, it is all of the countries. */
  readonly regions: readonly string[];
  readonly postcodes: readonly string[];
}

/** Where an order goes. What the buyer hasn't said yet is empty. */
export interface Destination {
  readonly country: string;
  readonly region: string;
  readonly postcode: string;
}

/** `unknown` if the buyer still has to say their state or their postcode. */
type Reaches = "yes" | "no" | "unknown";

function isIn({ countries, regions, postcodes }: Zone, to: Destination): Reaches {
  if (!countries.includes(to.country)) return "no";
  if (!regions.length && !postcodes.length) return "yes";
  if (regions.includes(to.region) || postcodes.some((some) => isAmong(to.postcode, some)))
    return "yes";
  const isMissing = (regions.length && !to.region) || (postcodes.length && !to.postcode);
  return isMissing ? "unknown" : "no";
}

/**
 * Whether a way of delivery reaches somebody. `goesTo` and `notTo` have countries, such as "GB", and IDs
 * of zones. Exclusions must also be resolved before offering the service.
 */
export function reaches(
  { goesTo, notTo }: { readonly goesTo: readonly string[]; readonly notTo: readonly string[] },
  zones: ReadonlyMap<string, Zone>,
  to: Destination,
): Reaches {
  const within = (places: readonly string[]): Reaches => {
    const all = places.map((place) => {
      const zone = zones.get(place);
      if (zone) return isIn(zone, to);
      return place === to.country ? "yes" : "no";
    });
    return all.find((one) => one === "yes") ?? all.find((one) => one === "unknown") ?? "no";
  };
  const included = within(goesTo);
  const excluded = within(notTo);
  if (included === "no" || excluded === "yes") return "no";
  return excluded === "unknown" ? "unknown" : included;
}
