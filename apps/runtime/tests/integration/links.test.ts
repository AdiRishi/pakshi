import { linkToPage } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const translated = true;
const lePhare = siteOf({
  languages: ["en", "fr"],
  collections: {
    articles: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
      },
    },
    home: {
      made: "single",
      fields: {
        button: { kind: "link", optional: true },
        body: { kind: "richText", translated, optional: true },
        rows: { kind: "list", fields: { more: { kind: "link" } } },
      },
    },
  },
});
const storm = { collection: "articles", id: "storm" };
const home = { collection: "home", id: "home" };
const languages = ["en", "fr"];
const site = "https://site.example";

const textWith = (href: string) => {
  const marks = [{ type: "link", attrs: { href } }];
  const line = { type: "paragraph", content: [{ type: "text", text: "Read on", marks }] };
  return { $text: { document: { type: "doc", content: [line] }, plain: "Read on" } };
};

/** Where the links of the first page lead for a visitor. */
async function linksIn(language: string) {
  const asked = {
    collection: "home",
    by: { id: "home" },
    language,
    withPrivate: false,
    include: [],
  };
  const answer = await askAsSite("data.get", asked, null);
  const { ok } = await answer.json<{
    ok: {
      button: unknown;
      rows: { more: unknown }[];
      body: { $text: { document: { content: { content: { marks: unknown[] }[] }[] } } };
    };
  }>();
  const [run] = ok.body.$text.document.content[0]?.content ?? [];
  return { button: ok.button, rows: ok.rows.map(({ more }) => more), inText: run?.marks };
}
const linked = ($path: string) => ({
  button: { $path },
  rows: [{ $path }],
  inText: [{ type: "link", attrs: { href: { $path } } }],
});

it("leads to a page wherever it is now, and nowhere while it isn't online", async () => {
  await openSite(lePhare);
  const olga = await openAsOwner("Olga");
  let revision: string | null = null;
  const write = async (language: string, values: Record<string, string>) => {
    const saved = await olga.call("content.save_draft", {
      ...storm,
      language,
      values,
      seo: null,
      revision,
    });
    ({ revision } = saved);
    return saved.revision;
  };
  const publish = async () => {
    const answer = await olga.call("content.publish", {
      ...storm,
      languages,
      revision: revision ?? "",
    });
    ({ revision } = answer);
  };
  await write("en", { title: "Storm" });
  await write("fr", { title: "Tempête" });
  await publish();

  // One that somebody chose, one that they typed, and one that they pasted from their browser.
  const chosen = linkToPage(storm);
  const first = await olga.call("content.save_draft", {
    ...home,
    language: "en",
    values: {
      button: chosen,
      body: textWith(`${site}/en/news/storm`),
      rows: [{ more: "/en/news/storm" }],
    },
    seo: null,
    revision: null,
  });
  const second = await olga.call("content.save_draft", {
    ...home,
    language: "fr",
    values: { body: textWith(chosen) },
    seo: null,
    revision: first.revision,
  });
  await olga.call("content.publish", { ...home, languages, revision: second.revision });
  expect(await linksIn("en")).toEqual(linked("/en/news/storm"));
  expect(await linksIn("fr")).toEqual(linked("/fr/news/tempete"));
  const { titles } = await olga.call("content.open", home);
  expect(titles).toContainEqual({ ...storm, title: "Storm" });

  await write("en", { slug: "the-storm" });
  await publish();
  expect(await linksIn("en")).toEqual(linked("/en/news/the-storm"));

  await olga.call("content.unpublish", { ...storm, languages });
  expect(await linksIn("en")).toEqual({ button: null, rows: [null], inText: [] });
});

it("refuses a link that could run code, once somebody publishes it", async () => {
  await openSite(lePhare);
  const olga = await openAsOwner("Olga");
  const { revision } = await olga.call("content.save_draft", {
    ...home,
    language: "en",
    values: { button: "javascript:alert(1)", rows: [{ more: "https://example.com" }] },
    seo: null,
    revision: null,
  });
  await expect(
    olga.call("content.publish", { ...home, languages, revision }),
  ).rejects.toMatchObject({
    problems: [{ path: "button", message: "Write a web address, such as https://example.com." }],
  });
});
