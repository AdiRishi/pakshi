import { expect, it } from "vitest";

import { sameClock } from "../../src/clock.ts";
import { formatDay, formatMoment, fromLocalInput, toLocalInput } from "../../src/format.ts";

const london = { locale: "en-GB", timeZone: "Europe/London" };
const sydney = { locale: "en-GB", timeZone: "Australia/Sydney" };

it("shows and reads a time on the site's clock", () => {
  const summer = "2027-07-01T08:00:00.000Z";
  expect(toLocalInput(summer, london)).toBe("2027-07-01T09:00");
  expect(fromLocalInput("2027-07-01T09:00", london)).toBe(summer);
  expect(fromLocalInput("2027-07-01T09:00", sydney)).toBe("2027-06-30T23:00:00.000Z");
  expect(formatMoment(Date.parse(summer), london, "medium")).toBe("1 Jul 2027, 09:00");
  expect(fromLocalInput("", london)).toBe("");
  expect(toLocalInput("soon", london)).toBe("");
});

it.each([
  [
    "moves a time that the clocks skip on by an hour",
    "2027-03-28T01:30",
    "2027-03-28T01:30:00.000Z",
  ],
  ["takes the first of a time that happens twice", "2027-10-31T01:30", "2027-10-31T00:30:00.000Z"],
  ["reads the time after a change", "2027-03-28T09:00", "2027-03-28T08:00:00.000Z"],
])("%s", (_case, text, moment) => {
  expect(fromLocalInput(text, london)).toBe(moment);
});

it("puts a moment under the day it has at the site", () => {
  const text = (key: string) => key;
  // SAFETY: The function only looks up two keys.
  const t = text as never;
  const now = Date.now();
  expect(formatDay(now, t, london)).toBe("inbox.today");
  expect(formatDay(Date.UTC(2020, 0, 1, 20), t, london)).toBe("1 January 2020");
  expect(formatDay(Date.UTC(2020, 0, 1, 20), t, sydney)).toBe("2 January 2020");
});

it("compares what two clocks show, not what their zones are called", () => {
  const [winter, summer] = [Date.UTC(2027, 0, 4, 9), Date.UTC(2027, 6, 1, 9)];
  expect(sameClock([winter, summer], "Europe/London", "Europe/Jersey")).toBe(true);
  expect(sameClock([winter], "Europe/London", "Africa/Accra")).toBe(true);
  expect(sameClock([winter, summer], "Europe/London", "Africa/Accra")).toBe(false);
});
