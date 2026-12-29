/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { markdown } from "pakshi";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import worker from "../../src/worker";
import { local } from "../local";

const open = (path: string) =>
  worker.fetch(new Request(new URL(path, "https://site.test")), env, createExecutionContext());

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
  const reader = await local.visitor();
  const contact = await open("/contact");
  expect(contact.status).toBe(200);
  const html = await contact.text();
  expect(html).toContain('action="/pakshi/forms/enquiries"');
  expect(html).toContain('name="email"');
  expect(html).toContain('name="message"');
  await local.submit("enquiries", { email: "jo@example.com", message: "Can I enter?" });
  expect(await reader.run(() => site.system.data.enquiries.all())).toMatchObject([
    { email: "jo@example.com", message: "Can I enter?" },
  ]);
});
