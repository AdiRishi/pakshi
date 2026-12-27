import { expect, it } from "vitest";

import { placeOf } from "../../src/hosting.ts";

it.each([
  ["Europe/London", "western-europe"],
  ["Europe/Kyiv", "eastern-europe"],
  ["Asia/Kolkata", "asia"],
  ["Asia/Tokyo", "japan-and-korea"],
  ["Asia/Dubai", "middle-east"],
  ["Indian/Mauritius", "africa"],
  ["America/New_York", "north-america-east"],
  ["America/Los_Angeles", "north-america-west"],
  ["Pacific/Honolulu", "north-america-west"],
  ["America/Argentina/Cordoba", "south-america"],
  ["Pacific/Auckland", "oceania"],
  ["UTC", null],
])("selects the hosting region for %s", (timeZone, place) => {
  expect(placeOf(timeZone)).toBe(place);
});
