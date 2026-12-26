import { placeOf } from "@repo/definition/hosting";
import { expect, it } from "vitest";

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
])("puts a business in %s near its visitors", (timeZone, place) => {
  expect(placeOf(timeZone)).toBe(place);
});
