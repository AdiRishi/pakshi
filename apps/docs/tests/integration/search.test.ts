import { markdown } from "pakshi";
import { expect, it } from "vitest";

import { find } from "../../src/find";
import { site } from "../../src/site";
import { local } from "../local";

it("links a matching passage to the published story and drops it after republication", async () => {
  const reader = await local.visitor();
  const search = () => reader.run(() => find({ words: "lighthouse" }));
  const { id } = await reader.run(() =>
    site.system.data.stories.drafts.create({
      title: "Night sailing",
      body: markdown("The lighthouse is closed."),
    }),
  );
  expect(await search()).toEqual([]);
  expect((await reader.fetch("/stories/night-sailing")).status).toBe(404);
  await local.publish("stories", {}, { id });

  const matches = await search();
  expect(matches).toMatchObject([{ id, excerpt: expect.stringContaining("lighthouse") }]);
  const story = matches?.[0];
  expect.assert(story);
  expect(new URL(story.url).pathname).toBe("/stories/night-sailing");
  const results = await reader.fetch("/search?q=lighthouse");
  expect(results.status).toBe(200);
  const html = await results.text();
  expect(html).toContain(`href="${story.url}">Night sailing</a>`);
  expect(html).toContain("<p>The lighthouse is closed.</p>");
  const article = await reader.fetch(story.url);
  expect(article.status).toBe(200);
  expect(await article.text()).toContain("The lighthouse is closed.");

  await local.publish("stories", { body: "The pier is closed." }, { id });
  expect(await search()).toEqual([]);
  expect(await reader.run(() => find({ words: "pier" }))).toMatchObject([
    { id, excerpt: expect.stringContaining("pier") },
  ]);
});
