/** The choices and numbers of the food bank, which the definition, the server and the pages share. */

export const allergens = [
  "Milk",
  "Eggs",
  "Nuts",
  "Gluten",
  "Fish",
  "Soya",
  "Meat",
  "Pork",
] as const;
export type Allergen = (typeof allergens)[number];
export const equipment = ["Cooker", "Fridge"] as const;
export const containers = ["Tin", "Jar", "Packet", "Bottle", "Box"] as const;

export const vans = ["Van 1", "Van 2"] as const;
export type Van = (typeof vans)[number];
export const collects = "They collect it";
export const parcelsPerVan = 14;

export const waiting = "Needs a yes";
/** What volunteers can say about a packed parcel. */
export const outcomes = ["Handed over", "Nobody home", "Didn't come"] as const;
export const statuses = [waiting, "To pack", "Packed", ...outcomes, "Cancelled"] as const;
export type Status = (typeof statuses)[number];

export const visitsPerHalfYear = 6;
export const useSoonDays = 10;

/**
 * A family's details go after eleven months and not after twelve. Pakshi and Cloudflare each keep
 * what was deleted for 30 more days, so nothing is left when the year is over.
 */
export const keepFamilyDays = 335;

export const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
