import { expect, it } from "vitest";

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
    const offline = await olga.call("content.unpublish", { collection: "pages", id, languages });
    revisions.set(id, offline.revision);
  };
  return { save, publish, write, takeOffline };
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

it("refuses a page below itself, and one below a page without an address", async () => {
  const { save, publish, write } = await openPages();
  await write("about", ["About", "À propos"]);
  await write("team", ["Team", "Équipe"], "about");
  await save("about", "en", { parentId: "team" });
  await expect(publish("about")).rejects.toMatchObject({
    fields: ["parentId"],
    message: "A page can't be below itself, or below a page that is already below it.",
  });

  await save("news", "en", { title: "News" });
  await publish("news", ["en"]);
  await save("storms", "en", { title: "Storms", parentId: "news" });
  await save("storms", "fr", { title: "Tempêtes" });
  await expect(publish("storms")).rejects.toThrow('"News" has no address in French yet.');
  await publish("storms", ["en"]);
  expect(await pageAt("news/storms")).toEqual(["storms", "/en/news/storms"]);
});
