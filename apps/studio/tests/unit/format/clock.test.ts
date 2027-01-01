import { expect, it } from "vitest";

import { fromLocalInput, moveToMinute } from "../../../src/format/clock.ts";

const london = { timeZone: "Europe/London", locale: "en-GB" };

it("rejects a time skipped by the spring clock change", () => {
  expect(fromLocalInput("2026-03-29T01:30", london)).toBeUndefined();
});

it("chooses the first occurrence of a time repeated in autumn", () => {
  expect(fromLocalInput("2026-10-25T01:30", london)).toBe(Date.parse("2026-10-25T01:30+01:00"));
});

it("keeps a drag within the second occurrence of a repeated hour", () => {
  const before = Date.parse("2027-10-31T01:30:55.123Z");
  expect(moveToMinute(before, "2027-10-31T01:45", london)).toBe(
    Date.parse("2027-10-31T01:45:55.123Z"),
  );
});
