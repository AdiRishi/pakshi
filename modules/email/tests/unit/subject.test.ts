import { expect, it } from "vitest";

import { subjectOf } from "../../src/sending/check.ts";

it("shortens a long subject without splitting the last emoji", () => {
  const prefix = "a".repeat(198);
  expect(subjectOf(prefix + "🙂🙂")).toBe(prefix + "…");
});
