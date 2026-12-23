import { expect, it } from "vitest";

import { shortens } from "../../src/inbox/retention.ts";

it("asks for confirmation when requests kept indefinitely would start to expire", () => {
  expect(shortens(null, 365)).toBe(true);
});

it("saves a longer or indefinite period without a warning", () => {
  expect(shortens(30, 90)).toBe(false);
  expect(shortens(365, null)).toBe(false);
});
