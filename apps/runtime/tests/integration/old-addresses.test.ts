import { expect, it } from "vitest";

import { askAsSite, openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const translated = true;
const newspaper = siteOf({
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
    about: {
      made: "single",
      label: "About us",
      path: "/about",
      fields: { motto: { kind: "text", optional: true } },
    },
  },
});
const asked = { search: null, cursor: null, limit: 50 };
const storm = { collection: "articles", id: "storm" };
const toStorm = { ...storm, language: "en" };

/** Where a visitor ends who follows an address without a page. */
async function follow(path: string) {
  const answer = await askAsSite("data.find_moved", { path }, null);
  return (await answer.json<{ ok: string | null }>()).ok;
}

it("leads an old address to a page, and nowhere while that page is offline", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { revision } = await olga.call("content.save_draft", {
    ...storm,
    language: "en",
    values: { title: "Storm" },
    seo: null,
    revision: null,
  });
  const online = await olga.call("content.publish", { ...storm, languages: ["en"], revision });
  const save = async (
    path: string,
    to: Parameters<typeof olga.call<"old_addresses.save">>[1]["to"],
  ) => olga.call("old_addresses.save", { path, was: null, to });
  await save("https://old.example/2019/05/storm.html/", toStorm);
  await save("/tickets", { address: "https://tickets.example/fair" });
  expect(await follow("/2019/05/storm.html?utm_source=letter")).toBe("/en/news/storm");
  expect(await follow("/tickets")).toBe("https://tickets.example/fair");
  // The router of the site finds a page only in small letters, and has no page at the second one.
  expect(await follow("/EN/News/Storm?from=letter")).toBe("/en/news/storm?from=letter");
  expect(await follow("/en/news/storm")).toBeNull();

  // An address that a page has or had, one that is taken, and two that lead to each other.
  for (const [path, to] of [
    ["/en/news/storm", { address: "/visit" }],
    ["/about", { address: "/visit" }],
    ["/tickets", toStorm],
    ["/", toStorm],
    ["/fair", { address: "/tickets" }],
    ["/fair", { address: "javascript:alert(1)" }],
    ["/fair", { address: "https://tickets.example:80800/" }],
    ["/fair", { address: String.raw`/\other.example` }],
    ["/robots.txt", toStorm],
    // The domain of the site, a query, capitals and an accent don't hide where it leads.
    ["/fair", { address: "/Fair?from=letter" }],
    ["/fair", { address: "https://site.example/fair" }],
    ["/fair", { address: "http://site.example/fair" }],
    ["/caf\u00e9", { address: "/cafe\u0301#menu" }],
  ] as const)
    await expect(save(path, to)).rejects.toMatchObject({
      code: expect.stringMatching(/duplicate|invalid/u),
    });

  const wes = await openAsColleague(olga, "Wes", "writer");
  await expect(
    wes.call("old_addresses.save", { path: "/w", was: null, to: toStorm }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await expect(wes.call("old_addresses.delete", { path: "/tickets" })).rejects.toMatchObject({
    code: "not_allowed",
  });

  // The page gets another address, and Pakshi keeps the one before.
  const renamed = await olga.call("content.save_draft", {
    ...storm,
    language: "en",
    values: { slug: "the-storm" },
    seo: null,
    revision: online.revision,
  });
  const moved = await olga.call("content.publish", {
    ...storm,
    languages: ["en"],
    revision: renamed.revision,
  });
  expect(await follow("/2019/05/storm.html")).toBe("/en/news/the-storm");
  const changed = await olga.call("old_addresses.list", { ...asked, show: "changed" });
  expect(changed.items).toMatchObject([
    { path: "/en/news/storm", leadsTo: { title: "Storm", path: "/en/news/the-storm" } },
  ]);

  await olga.call("content.unpublish", { ...storm, languages: ["en"], revision: moved.revision });
  expect(await follow("/2019/05/storm.html")).toBeNull();
  const kept = await olga.call("old_addresses.list", { ...asked, show: "staff", total: true });
  expect(kept).toMatchObject({
    total: 2,
    items: [
      { path: "/tickets", leadsTo: { address: "https://tickets.example/fair" }, by: "Olga" },
      { path: "/2019/05/storm.html", leadsTo: { title: "Storm", path: null } },
    ],
  });
  await olga.call("old_addresses.delete", { path: "/tickets" });
  expect(await follow("/tickets")).toBeNull();
});

it("finds a page by its label and by its texts in every language, the single ones first", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { revision } = await olga.call("content.save_draft", {
    ...storm,
    language: "en",
    values: { title: "About the storm" },
    seo: null,
    revision: null,
  });
  await olga.call("content.save_draft", {
    ...storm,
    language: "fr",
    values: { title: "Église et tempête" },
    seo: null,
    revision,
  });
  const find = async (search: string | null) =>
    (await olga.call("pages.find", { search })).items.map(({ title }) => title);
  // Nobody has written anything in "About us".
  expect(await find("about")).toEqual(["About us", "About the storm"]);
  expect(await find("tempête")).toEqual(["Église et tempête"]);
  expect(await find("Église")).toEqual(["Église et tempête"]);
  expect(await find("articles storm")).toEqual(["About the storm"]);
  for (let count = 0; count < 30; count += 1)
    await olga.call("content.save_draft", {
      collection: "articles",
      id: `n${count}`,
      language: "en",
      values: { title: `News ${count}` },
      seo: null,
      revision: null,
    });
  expect(await olga.call("pages.find", { search: null })).toMatchObject({ hasMore: true });
  expect(await olga.call("pages.find", { search: null, page: 1 })).toMatchObject({
    items: [{ title: "News 0" }, { title: "About the storm" }],
    hasMore: false,
  });
});
