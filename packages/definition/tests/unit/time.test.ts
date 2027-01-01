import { expect, it } from "vitest";

import {
  addDays,
  dayOf,
  dayRange,
  daysBetween,
  dayText,
  isDay,
  isTimeZone,
  momentOf,
  parseInstant,
  startOfDay,
} from "../../src/time.ts";

it("keeps a site's year independent of the host and includes the year in durable labels", () => {
  const now = Date.parse("2030-12-31T13:00Z");
  const today = dayOf(now, "Australia/Sydney");
  expect(today).toBe("2031-01-01");
  expect(dayOf(now, "America/Los_Angeles")).toBe("2030-12-31");
  expect(dayText("2030-12-31", "en-GB", today)).toContain("2030");
  expect(dayText(today, "en-GB", today)).not.toContain("2031");
  expect(dayText(today, "en-GB")).toContain("2031");
});

it("counts calendar days across leap years and centuries", () => {
  expect(isDay("2100-02-29")).toBe(false);
  expect(addDays("2000-02-28", 1)).toBe("2000-02-29");
  expect(daysBetween("2100-02-28", "2100-03-01")).toBe(1);
});

it("ends a range at the next local day, including half-hour changes", () => {
  expect(dayRange("2027-04-04", "Australia/Lord_Howe")).toEqual({
    from: Date.parse("2027-04-03T13:00Z"),
    until: Date.parse("2027-04-04T13:30Z"),
  });
  expect(startOfDay("2024-09-08", "America/Santiago")).toBe(Date.parse("2024-09-08T04:00Z"));
  expect(dayRange("2011-12-30", "Pacific/Apia")).toEqual({
    from: Date.parse("2011-12-30T10:00Z"),
    until: Date.parse("2011-12-30T10:00Z"),
  });
});

it("accepts the same fixed offsets for fields and scheduled jobs", () => {
  expect(isTimeZone("+05")).toBe(false);
  expect(isTimeZone("+05:00")).toBe(true);
  expect(isTimeZone("Nowhere/Unknown")).toBe(false);
});

it.each([
  "2027-02-29T12:30Z",
  "2027-02-28T12:30",
  "2027-02-28T12:30:60Z",
  "2027-02-28T12:30:00.1234Z",
])("rejects an invalid or imprecise instant %s", (text) => {
  expect(parseInstant(text)).toBeUndefined();
});

it("respects an explicit offset and keeps the exact millisecond", () => {
  expect(momentOf("2027-04-04T02:30:55.123+10:00", "Australia/Sydney")).toBe(
    Date.parse("2027-04-03T16:30:55.123Z"),
  );
});

it("keeps 9 am in London at the right UTC time across the spring clock change", () => {
  expect(momentOf("2027-03-27T09:00", "Europe/London")).toBe(Date.parse("2027-03-27T09:00Z"));
  expect(momentOf("2027-03-28T09:00", "Europe/London")).toBe(Date.parse("2027-03-28T08:00Z"));
});

it("rejects a time that London clocks skip in spring", () => {
  expect(momentOf("2026-03-29T01:30", "Europe/London")).toBeUndefined();
});

it("chooses the first occurrence of a time London clocks repeat in autumn", () => {
  expect(momentOf("2026-10-25T01:30", "Europe/London")).toBe(Date.parse("2026-10-25T00:30Z"));
});

it("keeps the seconds when a Kolkata time falls on the previous UTC day", () => {
  expect(momentOf("2026-01-01T00:15:30", "Asia/Kolkata")).toBe(Date.parse("2025-12-31T18:45:30Z"));
});
