import { expect, it } from "vitest";

import { nextRun } from "../../src/index.ts";

const next = (after: string, cron: string, timeZone: string) =>
  new Date(nextRun({ cron, timeZone }, Date.parse(after))).toISOString();

it("keeps 09:00 local time when the clocks change", () => {
  const monday = ["0 9 * * MON", "Europe/London"] as const;
  expect(next("2026-03-22T12:00Z", ...monday)).toBe("2026-03-23T09:00:00.000Z");
  expect(next("2026-03-23T09:00Z", ...monday)).toBe("2026-03-30T08:00:00.000Z");
});

it("runs a repeated autumn minute once and skips a missing spring minute", () => {
  const newYork = "America/New_York";
  expect(next("2026-11-01T04:00Z", "30 1 * * *", newYork)).toBe("2026-11-01T05:30:00.000Z");
  expect(next("2026-11-01T05:30Z", "30 1 * * *", newYork)).toBe("2026-11-02T06:30:00.000Z");
  expect(next("2026-03-08T05:00Z", "30 2 * * *", newYork)).toBe("2026-03-09T06:30:00.000Z");
});
