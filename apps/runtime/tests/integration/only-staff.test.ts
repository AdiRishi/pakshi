import { expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const site = siteOf({
  collections: {
    articles: {
      made: "content",
      path: "/news/$slug",
      fields: { title: { kind: "text" }, slug: { kind: "slug", from: "title" } },
    },
  },
  menus: { main: { label: "Main menu", default: [] } },
});
const storm = { collection: "articles", id: "storm", language: "en" };

it.each([
  ["the site's code", null],
  ["an extension", "sms"],
])("leaves to staff what only they may do, if %s asks for it", async (_, extension) => {
  await openSite(site);
  const olga = await openAsOwner();
  const draft = { ...storm, values: { title: "Storm" }, seo: null };
  const { revision } = await olga.call("content.save_draft", { ...draft, revision: null });
  const { language: _language, ...entry } = storm;

  for (const [call, input] of Object.entries({
    "content.save_draft": { ...draft, values: { title: "Sun" }, revision },
    "content.publish": { ...entry, languages: ["en"], revision },
    "menus.save": { name: "main", items: [], revision: null },
    "money.record": { payment: "one", way: "cash", day: "2027-03-04", buyer: null },
  })) {
    const answer = await askAsSite(call, input, null, null, 1, extension);
    expect(await answer.json()).toMatchObject({
      refused: { message: `There is no call "${call}".` },
    });
  }

  const publish = { ...entry, languages: ["en"], revision };
  await expect(olga.call("content.publish", publish)).resolves.toBeDefined();
});
