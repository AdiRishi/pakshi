import { expect, it } from "vitest";

import { canBePaid, isWatched, rejectionReason, wasTried } from "../../src/rules/attempts.ts";

it("reports prior payment or cancellation before changed terms on a late attempt", () => {
  const attempt = { terms: "monthly" };
  expect(rejectionReason({ state: "processing", terms: "monthly" }, attempt)).toBeNull();
  expect(rejectionReason({ state: "open", terms: "annual" }, attempt)).toBe("terms_changed");
  expect(rejectionReason({ state: "paid", terms: "annual" }, attempt)).toBe("paid_already");
  expect(rejectionReason({ state: "closed", terms: "annual" }, attempt)).toBe("cancelled");
});

it("skips the terms check only when there was no attempt", () => {
  const payment = { state: "open", terms: "course" } as const;
  expect(rejectionReason(payment, undefined)).toBeNull();
  expect(rejectionReason(payment, { terms: null })).toBe("terms_changed");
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
