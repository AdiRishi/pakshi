import { content, defineSite, field } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, assert, expect, it } from "vitest";

const guest = { name: field.text(), code: field.text({ private: true }) };
const site = defineSite({
  name: "Radio",
  timeZone: "Europe/London",
  languages: ["en", "fr"],
  data: {
    stories: content({
      fields: {
        body: field.richText({ blocks: { interview: { guest: field.group({ fields: guest }) } } }),
      },
    }),
  },
});
const local = await startTestSite(site);
afterAll(() => local.stop());
const code = await local.visitor();
const en = { language: "en" } as const;
const opened = { ...en, withPrivate: true } as const;
const hidden = { code: "invalid", fix: expect.stringContaining("withPrivate: true") };

it("protects a private value in a group inside a formatted text block", async () => {
  const { id } = await local.publish(
    "stories",
    {
      body: [{ type: "interview", guest: { name: "Jay", code: "123" } }],
    },
    en,
  );
  await code.run(async () => {
    const stories = site.system.data.stories.drafts;
    const story = await stories.get({ id }, en);
    assert.isNotNull(story);
    await expect(stories.update(id, { body: story.body }, en)).rejects.toMatchObject(hidden);
    const saved = await stories.get({ id }, opened);
    assert.isNotNull(saved);
    expect(saved.body).toMatchObject({
      document: { content: [{ attrs: { values: { guest: { code: "123" } } } }] },
    });
    await stories.update(id, { body: saved.body }, en);
  });
});
