import { expect, it } from "vitest";

import { shortens } from "../../src/inbox/retention.ts";

it("asks for confirmation only when a new period would delete requests sooner", () => {
  expect(shortens(null, 365)).toBe(true);
  expect(shortens(365, 90)).toBe(true);
  expect(shortens(30, 90)).toBe(false);
  expect(shortens(365, null)).toBe(false);
});
