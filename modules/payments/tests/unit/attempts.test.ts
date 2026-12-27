import { expect, it } from "vitest";

import { canBePaid, isExpected, isWatched, wasTried } from "../../src/rules/attempts.ts";

it("takes money for a payment once, and only for what it sells now", () => {
  const attempt = { terms: "monthly" };
  expect(isExpected({ state: "open", terms: "monthly" }, attempt)).toBe(true);
  expect(isExpected({ state: "processing", terms: "monthly" }, attempt)).toBe(true);
  expect(isExpected({ state: "paid", terms: "monthly" }, attempt)).toBe(false);
  expect(isExpected({ state: "closed", terms: "monthly" }, attempt)).toBe(false);
  expect(isExpected({ state: "open", terms: "annual" }, attempt)).toBe(false);
});

it("looks for late money, and lets the buyer pay again meanwhile", () => {
  expect([canBePaid({ state: "late" }), isWatched({ state: "late" })]).toEqual([false, true]);
  expect([canBePaid({ state: "asked" }), isWatched({ state: "asked" })]).toEqual([true, true]);
  expect([canBePaid({ state: "failed" }), isWatched({ state: "failed" })]).toEqual([false, false]);
});

it("doesn't call it a failure when somebody leaves a page", () => {
  expect(wasTried({ kind: "checkout", state: "open" })).toBe(false);
  expect(wasTried({ kind: "checkout", state: "processing" })).toBe(true);
  expect(wasTried({ kind: "charge", state: "asked" })).toBe(true);
});
