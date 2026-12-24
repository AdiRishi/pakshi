import type { FormSummary, InboxItem } from "@pakshi/staff";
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
      webhook: null,
      answers: { email: "guide@example.com", places: "four adults" },
    },
    {
      id: "walk",
      revision: 2,
      controls: ["integer", "text"],
      required: {},
      notification: null,
      webhook: null,
      questions: [{ id: "places", label: "Places", control: "integer" }],
    },
    "en",
  );
  expect(summary.rest).toEqual(["four adults"]);
});

it("shows choices in the words the visitor read and leaves out bare ticks", () => {
  const item: InboxItem = {
    form: "walk",
    receipt: "walk-2",
    submittedAt: 1000,
    revision: 1,
    read: false,
    archived: false,
    notification: null,
    webhook: null,
    locale: "fr",
    answers: {
      email: "guide@example.com",
      dog: true,
      extras: ["lunch", "photos"],
      distance: 4.125,
    },
  };
  const form: FormSummary = {
    id: "walk",
    revision: 1,
    controls: ["email", "checkbox", "multiChoice", "number"],
    required: {},
    locales: ["en", "fr"],
    notification: null,
    webhook: null,
    questions: [
      { id: "email", label: "Email", control: "email" },
      { id: "dog", label: "Bringing a dog", control: "checkbox" },
      {
        id: "extras",
        label: "Extras",
        control: "multiChoice",
        options: ["lunch", "photos"],
        optionLabels: { lunch: "Packed lunch", photos: "Photos" },
        translations: { fr: { optionLabels: { lunch: "Panier-repas" } } },
      },
      { id: "distance", label: "Distance", control: "number" },
    ],
  };
  expect(summarize(item, form, "en").rest).toEqual(["Panier-repas, Photos", "4.125"]);
  // The live labels may no longer mean what they did when an earlier revision was sent.
  expect(summarize(item, { ...form, revision: 2 }, "en").rest).toEqual(["lunch, photos", "4.125"]);
});
