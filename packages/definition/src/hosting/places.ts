/** Where most visitors of a site can be, as `pakshi.json` and Pakshi Cloud write it down. */
export const placeNames = [
  "africa",
  "asia",
  "eastern-europe",
  "middle-east",
  "north-america-east",
  "north-america-west",
  "oceania",
  "south-america",
  "western-europe",
] as const;
export type Place = (typeof placeNames)[number];

/**
 * Each place for a list, and as Cloudflare's hint for where to make a site's object. Only the first
 * request to an object counts, and nothing moves it later. Cloudflare has no objects in Africa, in
 * the Middle East or in South America, and then takes the nearest location that has some.
 */
export const places = {
  africa: { title: "Africa", hint: "afr" },
  asia: { title: "Asia", hint: "apac" },
  "eastern-europe": { title: "Eastern Europe", hint: "eeur" },
  "middle-east": { title: "Middle East", hint: "me" },
  "north-america-east": { title: "Eastern North America", hint: "enam" },
  "north-america-west": { title: "Western North America", hint: "wnam" },
  oceania: { title: "Australia, New Zealand and the Pacific", hint: "oc" },
  "south-america": { title: "South America", hint: "sam" },
  "western-europe": { title: "Western Europe", hint: "weur" },
} as const satisfies {
  readonly [Name in Place]: { readonly title: string; readonly hint: string };
};

/** A place inside a sentence, after "in". */
export const nameOfPlace = (place: Place) =>
  place === "middle-east" ? "the Middle East" : places[place].title;
