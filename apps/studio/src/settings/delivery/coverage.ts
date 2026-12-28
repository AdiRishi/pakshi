import type { Delivery, Zone } from "./data.ts";

const isWholeCountry = ({ regions, postcodes }: Pick<Zone, "regions" | "postcodes">) =>
  !regions.length && !postcodes.length;

/**
 * How a delivery treats a zone. Several can reach the same one, and then buyers there choose between
 * them. `null` if it goes elsewhere, or if buyers collect.
 */
export function reachOf(
  { collects, goesTo, notTo }: Pick<Delivery, "collects" | "goesTo" | "notTo">,
  zone: Pick<Zone, "id" | "countries">,
  zones: readonly Zone[],
): "named" | "around" | "left_out" | null {
  if (collects) return null;
  if (notTo.includes(zone.id)) return "left_out";
  if (goesTo.includes(zone.id)) return "named";
  const isAround = goesTo.some((place) => {
    const other = zones.find(({ id }) => id === place);
    if (!other) return zone.countries.includes(place);
    return isWholeCountry(other) && zone.countries.some((one) => other.countries.includes(one));
  });
  return isAround ? "around" : null;
}

/** Where nobody can have anything sent, as far as the names of countries and zones say it. */
export function gapsIn(
  deliveries: readonly Pick<Delivery, "collects" | "goesTo" | "notTo">[],
  zones: readonly Zone[],
  countries: readonly string[],
) {
  const sent = deliveries.filter(({ collects }) => !collects);
  const zoneOf = new Map(zones.map((zone) => [zone.id, zone]));
  /** Those that take all of a country, but for what they leave out. */
  const toAllOf = (country: string) =>
    sent.filter(({ goesTo }) =>
      goesTo.some((place) => {
        const zone = zoneOf.get(place);
        return zone ? isWholeCountry(zone) && zone.countries.includes(country) : place === country;
      }),
    );
  const named = new Set(sent.flatMap(({ goesTo }) => goesTo));
  const isReached = (country: string) =>
    named.has(country) ||
    [...named].some((place) => zoneOf.get(place)?.countries.includes(country));
  return {
    countries: countries.filter((country) => !isReached(country)),
    /** Only some zones of these are named, so the rest has nothing. */
    partly: countries.filter((country) => isReached(country) && !toAllOf(country).length),
    /** Every delivery to their country leaves these out, and none names them. */
    zones: zones.filter((zone) => {
      const [country = ""] = zone.countries;
      const around = toAllOf(country);
      return (
        !isWholeCountry(zone) &&
        around.length > 0 &&
        !named.has(zone.id) &&
        around.every(({ notTo }) => notTo.includes(zone.id))
      );
    }),
  };
}
