import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("keeps the app's contact form working alongside the added journal routes", async () => {
  await local.publish("articles", { title: "Races", story: "Entries close on Friday." });
  const reader = await local.visitor();
  const article = await reader.fetch("/journal/races");
  expect(article.status).toBe(200);
  expect(await article.text()).toContain("Entries close on Friday.");
  const contact = await reader.fetch("/contact");
  expect(contact.status).toBe(200);
  expect(await contact.text()).toContain('name="message"');
  await local.submit("enquiries", { email: "jo@example.com", message: "Can I enter?" });
  expect(await reader.run(() => site.system.data.enquiries.all())).toMatchObject([
    { email: "jo@example.com", message: "Can I enter?" },
  ]);
});
