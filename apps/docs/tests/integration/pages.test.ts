import { markdown } from "pakshi";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import { local } from "../local";

it("keeps the last published interview online while the producer corrects it", async () => {
  const reader = await local.visitor();
  const drafts = site.system.data.articles.drafts;
  const { id } = await reader.run(() =>
    drafts.create({
      title: "Night radio",
      slug: "night-radio",
      story: markdown("Starts at eight."),
    }),
  );
  const story = () => reader.fetch("/journal/night-radio");
  expect((await story()).status).toBe(404);
  expect(await (await reader.fetch("/journal")).text()).not.toContain("Night radio");

  await local.publish("articles", {}, { id });
  const list = await reader.fetch("/journal");
  expect(list.status).toBe(200);
  expect(await list.text()).toContain('href="/journal/night-radio"');
  await reader.run(() => drafts.update(id, { story: markdown("Starts at nine.") }));
  const online = await story();
  expect(online.status).toBe(200);
  const page = await online.text();
  expect(page).toContain("Starts at eight.");
  expect(page).not.toContain("Starts at nine.");

  await local.publish("articles", {}, { id });
  expect(await (await story()).text()).toContain("Starts at nine.");
  expect((await reader.fetch("/journal/missing")).status).toBe(404);
});
