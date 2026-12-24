import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { nextRun, Schedule } from "../../src/index.ts";

const weekly = { name: "weekly-groups", cron: "0 9 * * MON", timeZone: "Europe/London" };

function next(after: string, schedule: Partial<Schedule>) {
  return new Date(nextRun({ ...weekly, ...schedule }, Date.parse(after))).toISOString();
}

it("rejects invalid cron fields and unknown zones before a release goes live", () => {
  const valid = Schema.is(Schedule);
  expect(valid(weekly)).toBe(true);
  expect(valid({ ...weekly, cron: "0 9 29 FEB *" })).toBe(true);
  for (const cron of ["0 25 * * MON", "0 9 31 FEB *", "0 0 9 * * MON", "0 9 * * XYZ"])
    expect(valid({ ...weekly, cron })).toBe(false);
  for (const timeZone of ["Europe/Nowhere", "GMT+05:30", "+01:00"])
    expect(valid({ ...weekly, timeZone })).toBe(false);
});

it("keeps 09:00 local time when the clocks change", () => {
  expect(next("2026-03-22T12:00Z", {})).toBe("2026-03-23T09:00:00.000Z");
  expect(next("2026-03-23T09:00Z", {})).toBe("2026-03-30T08:00:00.000Z");
});

it("runs a repeated autumn minute once and skips a missing spring minute", () => {
  const newYork = { timeZone: "America/New_York" };
  expect(next("2026-11-01T04:00Z", { ...newYork, cron: "30 1 * * *" })).toBe(
    "2026-11-01T05:30:00.000Z",
  );
  expect(next("2026-11-01T05:30Z", { ...newYork, cron: "30 1 * * *" })).toBe(
    "2026-11-02T06:30:00.000Z",
  );
  expect(next("2026-03-08T05:00Z", { ...newYork, cron: "30 2 * * *" })).toBe(
    "2026-03-09T06:30:00.000Z",
  );
});

it("finds the later matching minute after a half-hour gap", () => {
  expect(
    next("2026-10-03T15:00Z", { cron: "15,35 2 * * *", timeZone: "Australia/Lord_Howe" }),
  ).toBe("2026-10-03T15:35:00.000Z");
});
