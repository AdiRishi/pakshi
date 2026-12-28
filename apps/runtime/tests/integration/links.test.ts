import { shopCollections } from "@repo/definition";
import { linkToPage } from "@repo/definition/wire";
import { expect, it } from "vitest";

import {
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
  type Studio,
  setPrices,
} from "../support/studio.ts";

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
    return answer;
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
  const moved = await publish();
  expect(await linksIn("en")).toEqual(linked("/en/news/the-storm"));

  await olga.call("content.unpublish", { ...storm, languages, revision: moved.revision });
  expect(await linksIn("en")).toEqual({ button: null, rows: [null], inText: [] });
});

const shop = { deliverTo: ["GB"], path: "/shop/$slug", fields: {} };
const market = siteOf({
  payments: { currencies: { GBP: "stripe" } },
  shop,
  roles: { notes: { label: "Notes", can: ["notes.edit"] } },
  collections: {
    ...shopCollections(shop),
    visits: { made: "records", fields: { family: { kind: "text" } } },
    notes: {
      made: "content",
      fields: { name: { kind: "text" }, more: { kind: "link", optional: true } },
    },
  },
});
const saveNew = async (
  studio: Studio,
  entry: { collection: string; id: string },
  values: Parameters<Studio["call"]>[1] & object,
) => {
  const { revision } = await studio.call("content.save_draft", {
    ...entry,
    language: "en",
    values: { ...values },
    seo: null,
    revision: null,
  });
  return revision;
};

it("leads to a product, whose collection has a slash in its name", async () => {
  await openSite(market);
  const olga = await openAsOwner("Olga");
  const hat = { collection: "shop/products", id: "hat" };
  const revision = await saveNew(olga, hat, { title: "Moor hat", variants: [{ id: "s" }] });
  await setPrices(olga, hat.id, { s: 2000 });
  await olga.call("content.publish", { ...hat, languages: ["en"], revision });
  for (const more of [linkToPage(hat), "/shop/moor-hat"]) {
    const note = { collection: "notes", id: crypto.randomUUID() };
    const written = await saveNew(olga, note, { name: "Hats", more });
    await olga.call("content.publish", { ...note, languages: ["en"], revision: written });
    const asked = { collection: "notes", by: { id: note.id }, language: "en", include: [] };
    const answer = await askAsSite("data.get", { ...asked, withPrivate: false }, null);
    expect(await answer.json()).toMatchObject({ ok: { more: { $path: "/shop/moor-hat" } } });
    const { titles } = await olga.call("content.open", note);
    expect(titles).toEqual([{ ...hat, title: "Moor hat" }]);
  }
});

it("names nothing in a link that its writer couldn't choose", async () => {
  await openSite(market);
  const olga = await openAsOwner("Olga");
  await olga.call("records.create", {
    collection: "visits",
    id: "v1",
    values: { family: "Okafor" },
  });
  await saveNew(olga, { collection: "shop/products", id: "hat" }, { title: "Not for sale yet" });
  const nina = await openAsColleague(olga, "Nina", "notes");
  for (const page of [
    { collection: "visits", id: "v1" },
    { collection: "shop/products", id: "hat" },
  ]) {
    const note = { collection: "notes", id: crypto.randomUUID() };
    await saveNew(nina, note, { name: "Probe", more: linkToPage(page) });
    expect((await nina.call("content.open", note)).titles).toEqual([]);
  }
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
