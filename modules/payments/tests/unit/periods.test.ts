import { expect, it } from "vitest";

import { endOf, type Every } from "../../src/rules/periods.ts";

const ends = (from: string, every: Every, periods: readonly number[], zone = "UTC") =>
  periods.map((count) =>
    new Date(endOf({ from: Date.parse(from), periods: count }, every, zone)).toISOString(),
  );

it("comes back to the 31st after a short month, also in a leap year", () => {
  expect(ends("2028-01-31T10:00Z", "month", [1, 2, 3, 12])).toEqual([
    "2028-02-29T10:00:00.000Z",
    "2028-03-31T10:00:00.000Z",
    "2028-04-30T10:00:00.000Z",
    "2029-01-31T10:00:00.000Z",
  ]);
  expect(ends("2027-01-31T10:00Z", "month", [1, 2])).toEqual([
    "2027-02-28T10:00:00.000Z",
    "2027-03-31T10:00:00.000Z",
  ]);
  expect(ends("2028-02-29T10:00Z", "year", [1, 4])).toEqual([
    "2029-02-28T10:00:00.000Z",
    "2032-02-29T10:00:00.000Z",
  ]);
});

it("counts weeks and quarters, and keeps the time of day when the clocks change", () => {
  expect(ends("2027-03-24T09:00Z", "week", [1, 2], "Europe/London")).toEqual([
    "2027-03-31T08:00:00.000Z",
    "2027-04-07T08:00:00.000Z",
  ]);
  expect(ends("2027-11-30T10:00Z", "quarter", [1, 2])).toEqual([
    "2028-02-29T10:00:00.000Z",
    "2028-05-30T10:00:00.000Z",
  ]);
});

it("goes by the calendar of the site, where it can be another day already", () => {
  // In Kolkata this is 1 February, 02:00.
  expect(ends("2027-01-31T20:30Z", "month", [1], "Asia/Kolkata")).toEqual([
    "2027-02-28T20:30:00.000Z",
  ]);
  // At 09:00 in London, before and after the clocks change.
  expect(ends("2027-03-10T09:00Z", "month", [1], "Europe/London")).toEqual([
    "2027-04-10T08:00:00.000Z",
  ]);
});
