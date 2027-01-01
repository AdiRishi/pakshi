import { expect, it } from "vitest";

import { inDatabase, rows, measureDatabaseWork } from "../support/database.ts";
import { askAsSite, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const translated = true;
const lePhare = siteOf({
  languages: ["en", "fr"],
  collections: {
    pages: {
      made: "content",
      path: "/$language/$slug",
      fields: {
        title: { kind: "text", translated },
        parentId: { kind: "reference", to: "pages", optional: true },
        slug: { kind: "slug", from: "title", under: "parentId", translated },
      },
    },
    articles: {
      made: "content",
      label: "Reports",
      path: "/$language/news/$slug",
      fields: { title: { kind: "text" }, slug: { kind: "slug", from: "title" } },
    },
    contact: { made: "single", label: "Contact us", path: "/$language/contact", fields: {} },
  },
});
const languages = ["en", "fr"];

/** Studio with the pages of the site, which it writes and publishes in both languages at once. */
async function openPages() {
  await openSite(lePhare);
  const olga = await openAsOwner("Olga");
  const revisions = new Map<string, string>();
  const save = async (id: string, language: string, values: Record<string, string | null>) => {
    const { revision } = await olga.call("content.save_draft", {
      collection: "pages",
      id,
      language,
      values,
      seo: null,
      revision: revisions.get(id) ?? null,
    });
    revisions.set(id, revision);
    return revision;
  };
  const publish = async (id: string, chosen = languages) => {
    const revision = revisions.get(id) ?? "";
    const entry = { collection: "pages", id };
    const online = await olga.call("content.publish", { ...entry, languages: chosen, revision });
    revisions.set(id, online.revision);
  };
  const write = async (id: string, [en, fr]: readonly [string, string], parentId?: string) => {
    await save(id, "en", { title: en, parentId: parentId ?? null });
    await save(id, "fr", { title: fr });
    await publish(id);
  };
  const takeOffline = async (id: string) => {
    const offline = await olga.call("content.unpublish", {
      collection: "pages",
      id,
      languages,
      revision: revisions.get(id) ?? "",
    });
    revisions.set(id, offline.revision);
  };
  return { olga, save, publish, write, takeOffline };
}

/** The page that a visitor gets at a slug, with its address. */
async function pageAt(slug: string, language = "en") {
  const asked = { collection: "pages", by: { key: { slug } }, language, include: [] };
  const answer = await askAsSite("data.get", { ...asked, withPrivate: false }, null);
  const { ok } = await answer.json<{ ok: { id: string; url: { $path: string } } | null }>();
  return ok && [ok.id, ok.url.$path];
}

it("puts pages below others, and takes them along to another address", async () => {
  const { save, publish, write, takeOffline } = await openPages();
  await write("about", ["About", "À propos"]);
  await write("team", ["Team", "Équipe"], "about");
  await write("board", ["Board", "Bureau"], "team");
  await write("aboutus", ["About us all", "Nous"]);
  expect(await pageAt("about/team/board")).toEqual(["board", "/en/about/team/board"]);
  expect(await pageAt("a-propos/equipe", "fr")).toEqual(["team", "/fr/a-propos/equipe"]);

  await takeOffline("team");
  await save("about", "en", { slug: "who-we-are" });
  await publish("about");
  expect(await pageAt("who-we-are/team/board")).toEqual(["board", "/en/who-we-are/team/board"]);
  expect(await pageAt("a-propos/equipe/bureau", "fr")).toEqual([
    "board",
    "/fr/a-propos/equipe/bureau",
  ]);
  expect(await pageAt("about-us-all")).toEqual(["aboutus", "/en/about-us-all"]);
  // An old address leads on, also in the hand of a visitor and for a page that comes back later.
  expect(await pageAt("about/team/board")).toEqual(["board", "/en/who-we-are/team/board"]);
  await publish("team");
  expect(await pageAt("who-we-are/team")).toEqual(["team", "/en/who-we-are/team"]);

  await save("team", "en", { parentId: null });
  await publish("team");
  expect(await pageAt("team/board")).toEqual(["board", "/en/team/board"]);
  const sitemap = await onSite("/sitemap.xml");
  expect(await sitemap.text()).toContain("/en/team/board<");
});

it("finds every descendant by its new address as soon as the parent moves", async () => {
  const { save, publish, write } = await openPages();
  await write("road", ["Straße", "Rue"]);
  await write("school", ["École", "École"], "road");
  await write("class", ["Classes", "Cours"], "school");
  await save("road", "en", { slug: "Große" });
  await publish("road", ["en"]);

  const count = async (slug: Record<string, string>, language = "en") => {
    const answer = await askAsSite(
      "data.count",
      { collection: "pages", language, where: { slug } },
      null,
    );
    return (await answer.json<{ ok: number }>()).ok;
  };
  expect(await count({ startsWith: "GROSSE/" })).toBe(2);
  expect(await count({ contains: "grosse/ecole/classes" })).toBe(1);
  expect(await count({ startsWith: "strasse/" })).toBe(0);
  expect(await count({ startsWith: "rue/" }, "fr")).toBe(2);
});

it("moves a page in every language in which it is online, and says so before", async () => {
  const { olga, save, publish, write } = await openPages();
  await write("about", ["About", "À propos"]);
  await write("who", ["Who", "Qui"]);
  await write("team", ["Team", "Équipe"], "about");
  await write("board", ["Board", "Bureau"], "team");
  await save("team", "en", { parentId: "who" });
  const revision = await save("team", "fr", { slug: "groupe" });
  const team = { collection: "pages", id: "team" };
  const warnings = await olga.call("content.left_out", { ...team, languages: ["en"], revision });
  expect(warnings).toContainEqual(expect.stringContaining("French"));
  expect(warnings).toContainEqual(expect.stringMatching(/\b1 page\b/u));
  await publish("team", ["en"]);
  expect(await pageAt("who/team/board")).toEqual(["board", "/en/who/team/board"]);
  // The new French address that somebody wrote waits until French is published.
  expect(await pageAt("a-propos/equipe", "fr")).toEqual(["team", "/fr/qui/equipe"]);
  expect(await pageAt("qui/groupe", "fr")).toBeNull();
  expect(await pageAt("qui/equipe/bureau", "fr")).toEqual(["board", "/fr/qui/equipe/bureau"]);
  expect((await olga.call("content.open", team)).tree).toEqual({ above: "who", below: 1 });
});

it("refuses an address that a page of another collection has", async () => {
  const { olga, save, publish, write } = await openPages();
  const report = { collection: "articles", id: "storm" };
  const { revision } = await olga.call("content.save_draft", {
    ...report,
    language: "en",
    values: { title: "Storm" },
    seo: null,
    revision: null,
  });
  await olga.call("content.publish", { ...report, languages, revision });
  await write("news", ["Older news", "Anciennes"]);
  await write("storm", ["Storm", "Tempête"], "news");
  await save("news", "en", { slug: "news" });
  await expect(publish("news")).rejects.toThrow(
    '"Storm" in Reports has the address /en/news/storm, or had it before.',
  );
  expect(await pageAt("older-news/storm")).toEqual(["storm", "/en/older-news/storm"]);
  await save("contact", "en", { title: "Contact" });
  await expect(publish("contact", ["en"])).rejects.toThrow('"Contact us"');
});

it("moves thousands of pages without reading all of them for each one", async () => {
  const { save, publish, write } = await openPages();
  await write("about", ["About", "À propos"]);
  await write("team", ["Team", "Équipe"], "about");
  const many = 3000;
  const numbers = `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${many})`;
  await inDatabase((sql) => {
    sql.exec(`${numbers} INSERT INTO pakshi_addresses (collection, key, language, slug, entry, since)
      SELECT collection, key, language, slug || '/' || i, 'below-' || i, since
      FROM pakshi_addresses, n WHERE entry = 'team'`);
    sql.exec(`${numbers} INSERT INTO content_pages (id, language, published_at, "slug:slug")
      SELECT 'below-' || i, language, published_at, "slug:slug" || '/' || i
      FROM content_pages, n WHERE id = 'team'`);
  });
  await save("about", "en", { slug: "who-we-are" });
  const { rowsRead } = await measureDatabaseWork(() => publish("about"));
  expect(rowsRead).toBeGreaterThan(0);
  expect(rowsRead).toBeLessThan(100 * many);
  expect(
    await rows(`SELECT count(*) AS moved FROM content_pages
    WHERE "slug:slug" LIKE 'who-we-are/team/%'`),
  ).toEqual([{ moved: many }]);
});

it("refuses to move a page below its own descendant", async () => {
  const { save, publish, write } = await openPages();
  await write("about", ["About", "À propos"]);
  await write("team", ["Team", "Équipe"], "about");
  await save("about", "en", { parentId: "team" });
  await expect(publish("about")).rejects.toMatchObject({
    code: "invalid",
    fields: ["parentId"],
  });
  expect(await pageAt("about/team")).toEqual(["team", "/en/about/team"]);
});

it("identifies the language in which the parent needs an address", async () => {
  const { save, publish } = await openPages();
  await save("news", "en", { title: "News" });
  await publish("news", ["en"]);
  await save("storms", "en", { title: "Storms", parentId: "news" });
  await save("storms", "fr", { title: "Tempêtes" });
  await expect(publish("storms")).rejects.toMatchObject({
    code: "invalid",
    fields: ["parentId"],
    message: expect.stringMatching(/News.*French/u),
  });
  await publish("storms", ["en"]);
  expect(await pageAt("news/storms")).toEqual(["storms", "/en/news/storms"]);
});
