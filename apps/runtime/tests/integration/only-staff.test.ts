import type { Json } from "@repo/definition/wire";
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
  payments: { currencies: { GBP: "stripe" } },
});
const storm = { collection: "articles", id: "storm" };

it.each([
  ["the site's code", null],
  ["an extension", "sms"],
])("keeps staff operations unavailable to %s", async (_, extension) => {
  const release = await openSite(site);
  const olga = await openAsOwner();
  const refused = async (call: string, input: Json) => {
    const answer = await askAsSite(call, input, null, null, release, extension);
    expect(await answer.json()).toMatchObject({ refused: { code: "invalid" } });
  };

  const draft = { ...storm, language: "en", values: { title: "Storm" }, seo: null };
  const first = await olga.call("content.save_draft", { ...draft, revision: null });
  const edit = { ...draft, values: { title: "Sun" }, revision: first.revision };
  await refused("content.save_draft", edit);
  const { revision } = await olga.call("content.save_draft", edit);
  const publish = { ...storm, languages: ["en"], revision };
  await refused("content.publish", publish);
  await olga.call("content.publish", publish);

  const menu = {
    name: "main",
    entries: [{ id: "news", label: null, to: storm, items: [] }],
    revision: null,
  };
  await refused("menus.save", menu);
  await olga.call("menus.save", menu);

  const { id } = await olga.call("money.ask", {
    title: "Subscription",
    amount: { $money: [1000, "GBP"] },
    buyer: { name: "Ines", email: null },
    language: null,
    due: null,
    sends: false,
    once: "subscription",
  });
  const day = new Date().toISOString().slice(0, 10);
  const cash = { payment: id, way: "cash", day, buyer: null } as const;
  await refused("money.record", cash);
  await olga.call("money.record", cash);
});
