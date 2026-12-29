import { expect, it } from "vitest";

import { timeOf } from "../../../src/reports/times.ts";

const london = { locale: "en-GB", timeZone: "Europe/London" };

// Half past midnight in London, where it is April already.
const now = Date.parse("2027-03-31T23:30:00Z");

it("compares a period that isn't over with the one before up to the same hour", () => {
  const { first, last, now: year, before, unit } = timeOf({ time: "year" }, london, now);
  expect([first, last, unit]).toEqual(["2027-01-01", "2027-04-01", "week"]);
  expect(before.days[0]).toBe("2026-01-01");
  expect(new Date(before.until).toISOString()).toBe("2026-04-01T00:00:00.000Z");
  // The first week begins with the year, and the others on a Monday.
  expect(year.days.slice(0, 3)).toEqual(["2027-01-01", "2027-01-04", "2027-01-11"]);
});

it("begins each day by the site's clock, also after the clocks change", () => {
  const { now: days, before } = timeOf({ days: ["2027-03-27", "2027-03-29"] }, london, now);
  expect(days.steps.map((at) => new Date(at).toISOString())).toEqual([
    "2027-03-27T00:00:00.000Z",
    "2027-03-28T00:00:00.000Z",
    "2027-03-28T23:00:00.000Z",
  ]);
  expect(before.days).toEqual(["2027-03-24", "2027-03-25", "2027-03-26"]);
  expect(before.until).toBe(days.from);
});

it("knows the last quarter, also across the end of a year", () => {
  const february = Date.parse("2027-02-10T12:00:00Z");
  const { first, last, before } = timeOf({ time: "lastQuarter" }, london, february);
  expect([first, last]).toEqual(["2026-10-01", "2026-12-31"]);
  expect(before.days[0]).toBe("2026-07-01");
});
