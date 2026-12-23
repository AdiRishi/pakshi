import { expect, it } from "vitest";

import { formatClock, readTimetable, weekdayName } from "../../../src/activity/timetable.ts";

it.each([
  ["0 9 * * MON", [1]],
  ["0 9 * * 1-5", [1, 2, 3, 4, 5]],
  ["0 9 * * sat,SUN", [0, 6]],
  ["0 9 * * 5-7", [0, 5, 6]],
  ["0 9 * * *", [0, 1, 2, 3, 4, 5, 6]],
])("reads the days of %s", (cron, days) => {
  expect(readTimetable(cron)).toEqual({ kind: "weekly", days, at: { hour: 9, minute: 0 } });
});

it("keeps the days of a job that runs several times a day without promising one time", () => {
  expect(readTimetable("*/15 9-17 * * MON")).toEqual({ kind: "weekly", days: [1], at: undefined });
});

it("reads a monthly date", () => {
  expect(readTimetable("30 8 1 * *")).toEqual({
    kind: "monthly",
    date: 1,
    at: { hour: 8, minute: 30 },
  });
});

it.each(["0 9 1 * MON", "0 9 1 JAN *", "0 9 1,15 * *", "0 9 * * MON#2", "0 9 * * */2"])(
  "does not guess at %s",
  (cron) => {
    expect(readTimetable(cron)).toEqual({ kind: "custom" });
  },
);

it("names days and times in the reader's language", () => {
  expect(weekdayName(1, "en", "long")).toBe("Monday");
  expect(weekdayName(0, "fr", "long")).toBe("dimanche");
  expect(formatClock({ hour: 9, minute: 5 }, "en-GB")).toBe("09:05");
});
