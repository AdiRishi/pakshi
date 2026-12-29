import { expect, it } from "vitest";

import { fromLocalInput } from "../../../src/format/clock.ts";

const london = { timeZone: "Europe/London", locale: "en-GB" };

it("moves a skipped time forward by the spring clock change", () => {
  expect(fromLocalInput("2026-03-29T01:30", london)).toBe(Date.parse("2026-03-29T02:30+01:00"));
});

it("chooses the first occurrence of a time repeated in autumn", () => {
  expect(fromLocalInput("2026-10-25T01:30", london)).toBe(Date.parse("2026-10-25T01:30+01:00"));
});
