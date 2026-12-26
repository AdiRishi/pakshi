/** Where the post brings something. What somebody left out is an empty text. */
export interface Place {
  /** The street and the number. */
  readonly line1: string;
  /** A flat, or the part of a town where the country has one in its addresses. */
  readonly line2: string;
  readonly city: string;
  /** A state, a province or an island, as its code where the country has codes: "RJ", "OR", "VIC". */
  readonly region: string;
  readonly postcode: string;
  /** Such as "IN". */
  readonly country: string;
}

/** A place with whoever is there. */
export interface Address extends Place {
  readonly name: string;
  readonly phone: string;
}

/** Only the place, of something that has more, such as the address of an order. */
export const placeIn = ({ line1, line2, city, region, postcode, country }: Place): Place => ({
  line1,
  line2,
  city,
  region,
  postcode,
  country,
});

export const partsOfPlace = ["line1", "line2", "city", "region", "postcode"] as const;
/** What somebody types once the country is clear. */
export type PlacePart = (typeof partsOfPlace)[number];
