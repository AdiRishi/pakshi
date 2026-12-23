import { expect, it } from "vitest";

import { contactOf, summarize } from "../../src/inbox/summary.ts";

it("addresses the reply to the contact even when billing appears first", () => {
  expect(
    contactOf({ billingEmail: "payments@example.com", email: "sales&support@example.com" }),
  ).toBe("sales&support@example.com");
});

it("never substitutes the billing address for an invalid contact", () => {
  expect(contactOf({ email: "no address", billingEmail: "billing@example.com" })).toBeUndefined();
});

it("omits the reply shortcut when two addresses have no designated contact", () => {
  expect(
    contactOf({ parent: "sam@example.com", teacher: "sales&support@example.com" }),
  ).toBeUndefined();
});

it("keeps a past text answer readable when a question now accepts numbers", () => {
  const summary = summarize(
    {
      form: "walk",
      receipt: "walk-1",
      submittedAt: 1000,
      revision: 1,
      read: false,
      archived: false,
      notification: null,
      answers: { email: "guide@example.com", places: "four adults" },
    },
    {
      id: "walk",
      revision: 2,
      controls: ["integer", "text"],
      required: {},
      notification: null,
      questions: [{ id: "places", label: "Places", control: "integer" }],
    },
    "en",
  );
  expect(summary.rest).toEqual(["four adults"]);
});
