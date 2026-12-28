import type { Place } from "@repo/addresses";

/** The lines of an address as somebody reads it. A buyer can have only a country. */
export const placeLines = (
  { line1, line2, city, region, postcode, country }: Place,
  countryName: (country: string) => string,
) =>
  [
    line1,
    line2,
    [[city, region].filter(Boolean).join(", "), postcode].filter(Boolean).join(" "),
    countryName(country),
  ].filter(Boolean);
