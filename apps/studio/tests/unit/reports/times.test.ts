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
  expect(before.until).toBe(Date.parse("2027-03-27T00:00:00Z"));
});

it("compares the four days before the first Monday of October with four days in July", () => {
  const february = Date.parse("2027-02-10T12:00:00Z");
  const { first, last, now: autumn, before } = timeOf({ time: "lastQuarter" }, london, february);
  expect([first, last]).toEqual(["2026-10-01", "2026-12-31"]);
  expect(autumn.days.slice(0, 3)).toEqual(["2026-10-01", "2026-10-05", "2026-10-12"]);
  expect(before.days.slice(0, 3)).toEqual(["2026-07-01", "2026-07-05", "2026-07-12"]);
});

it("includes the extra hour of the last day in October sales", () => {
  const november = Date.parse("2027-11-01T12:00:00Z");
  const { now: october } = timeOf({ time: "lastMonth" }, london, november);
  expect(october.steps.at(-1)).toBe(Date.parse("2027-10-30T23:00:00Z"));
  expect(october.until).toBe(Date.parse("2027-11-01T00:00:00Z"));
});

it("compares March sales with February without losing the first three days of March", () => {
  const { now: march, before } = timeOf({ time: "lastMonth" }, london, now);
  expect(march.days).toHaveLength(31);
  expect(march.days[0]).toBe("2027-03-01");
  expect(before.days).toHaveLength(28);
  expect(before.days.at(-1)).toBe("2027-02-28");
});

it("keeps sales through the end of February once March runs past it", () => {
  const utc = { locale: "en-GB", timeZone: "UTC" };
  const { before } = timeOf({ time: "month" }, utc, Date.parse("2026-03-31T05:15Z"));
  expect(before.until).toBe(Date.parse("2026-03-01T00:00Z"));
});

it("compares the first hour of a 25-hour day with the first hour last month", () => {
  const ny = { locale: "en-US", timeZone: "America/New_York" };
  const { before } = timeOf({ time: "month" }, ny, Date.parse("2026-11-01T04:20Z"));
  expect(before.steps).toEqual([Date.parse("2026-10-01T04:00Z")]);
  expect(before.until).toBe(Date.parse("2026-10-01T05:00Z"));
});

it("rounds to the next hour on the shop clock even when UTC is half an hour out", () => {
  const india = { locale: "en-IN", timeZone: "Asia/Kolkata" };
  const { before } = timeOf({ time: "today" }, india, Date.parse("2026-03-01T05:45Z"));
  expect(before.until).toBe(Date.parse("2026-02-28T06:30Z"));
});

it("keeps the two extra days of the prior quarter out of the last shared week", () => {
  const report = timeOf({ time: "lastQuarter" }, london, Date.parse("2026-04-12T12:00Z"));
  expect(report.now.days.at(-1)).toBe("2026-03-30");
  expect(report.before.days.slice(-2)).toEqual(["2025-12-28", "2025-12-30"]);
  expect(report.before.until).toBe(Date.parse("2026-01-01T00:00Z"));
});

it("compares the first two days of a custom monthly chart with two earlier days", () => {
  const report = timeOf({ days: ["2026-03-30", "2026-10-31"] }, london, now);
  expect(report.now.days.slice(0, 2)).toEqual(["2026-03-30", "2026-04-01"]);
  expect(report.before.days.slice(0, 2)).toEqual(["2025-08-26", "2025-08-28"]);
});

it("compares the same month in a leap year on an annual chart", () => {
  const report = timeOf({ time: "year" }, london, Date.parse("2025-10-01T12:30Z"));
  expect(report.before.days.at(-1)).toBe("2024-10-01");
  expect(report.before.until).toBe(Date.parse("2024-10-01T13:00Z"));
});
