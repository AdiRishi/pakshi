import { expect, it } from "vitest";

import { firstDayKept } from "../../src/values.ts";

it.each([
  ["90 days", "2027-03-01", "2026-12-01"],
  ["1 month", "2027-05-31", "2027-04-30"],
  ["1 month", "2027-03-31", "2027-02-28"],
  ["1 year", "2028-02-29", "2027-02-28"],
  ["18 months", "2027-01-15", "2025-07-15"],
  ["100 years", "2027-06-30", "1927-06-30"],
])("applies %s on %s with %s as the first retained day", (retain, today, first) => {
  expect(firstDayKept(retain, today)).toBe(first);
});

it.each(["0 days", "101 years", "2 weeks", "a year", "1.5 years"])(
  "rejects an invalid retention period of %s",
  (retain) => {
    expect(firstDayKept(retain, "2027-06-30")).toBeUndefined();
  },
);
