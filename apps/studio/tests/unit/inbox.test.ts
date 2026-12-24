import { expect, it } from "vitest";

import { contactOf } from "../../src/inbox/summary.ts";

it("replies only to an address that is certainly the visitor's", () => {
  const billingEmail = "payments@example.com";
  expect(contactOf({ billingEmail, email: "sam@example.com" })).toBe("sam@example.com");
  expect(contactOf({ billingEmail, email: "no address" })).toBeUndefined();
  expect(contactOf({ parent: "sam@example.com", teacher: "school@example.com" })).toBeUndefined();
});
