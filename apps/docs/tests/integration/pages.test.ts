import { expect, it } from "vitest";

import { local } from "../local";

it("links the journal to a readable article and returns 404 for a missing slug", async () => {
  await local.publish("articles", { title: "Harbour news", story: "The ferry runs again." });
  const reader = await local.visitor();
  const list = await reader.fetch("/journal");
  expect(list.status).toBe(200);
  expect(await list.text()).toContain('href="/journal/harbour-news"');
  const article = await reader.fetch("/journal/harbour-news");
  expect(article.status).toBe(200);
  expect(await article.text()).toContain("The ferry runs again.");
  expect((await reader.fetch("/journal/missing")).status).toBe(404);
});
