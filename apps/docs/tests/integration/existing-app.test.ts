import { markdown } from "pakshi";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import { open, sendEnquiry } from "../contact";
import { local } from "../local";

it("shows the interview on the TanStack route only after publication", async () => {
  const reader = await local.visitor();
  const { id } = await reader.run(() =>
    site.system.data.articles.drafts.create({
      title: "First light",
      story: markdown("We go on air at dawn."),
    }),
  );
  const journal = await open("/journal");
  expect(journal.status).toBe(200);
  expect(await journal.text()).not.toContain("First light");
  expect((await open("/journal/first-light")).status).toBe(404);
  await local.publish("articles", { title: "First light", story: "We go on air at dawn." }, { id });
  const article = await open("/journal/first-light");
  expect(article.status).toBe(200);
  expect(await article.text()).toContain("We go on air at dawn.");
});

it("lets readers send enquiries through the TanStack contact route", async () => {
  const enquiry = { email: "jo@example.com", message: "Can I enter?" };
  expect(await sendEnquiry(enquiry)).toMatchObject([enquiry]);
});
