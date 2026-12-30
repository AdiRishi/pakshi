import { expect, it } from "vitest";

import {
  advanceTo,
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  siteOf,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const translated = true;
const newspaper = siteOf({
  languages: ["en", "fr"],
  collections: {
    articles: {
      made: "content",
      path: "/$language/news/$slug",
      fields: {
        source: { kind: "text", private: true },
        title: { kind: "text", translated },
        slug: { kind: "slug", from: "title", translated },
      },
    },
    about: {
      made: "single",
      label: "About us",
      path: "/$language/about",
      fields: { headline: { kind: "text", translated, optional: true } },
    },
  },
  menus: {
    main: {
      label: "Main menu",
      default: [
        { path: "/$language/news", label: { en: "News", fr: "Actualités" } },
        { page: "about" },
        { label: "More", items: [{ page: "about" }] },
      ],
    },
  },
});
const storm = { collection: "articles", id: "storm" };
const about = { collection: "about", id: "about" };
const languages = ["en", "fr"];

/** What a visitor sees, as "Label /address", with what is below it in a list of its own. */
async function menuIn(language: string, release = 1) {
  const answer = await askAsSite("menus.get", { name: "main", language }, null, null, release);
  const { ok } = await answer.json<{
    ok: { label: string; url: { $path: string } | null; items: { label: string }[] }[];
  }>();
  return ok.map(({ label, url, items }) => [
    `${label} ${url?.$path ?? ""}`.trim(),
    ...items.map((item) => item.label),
  ]);
}

it("shows what staff arranged, with the pages that are online, until they go back", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const news = ["News /en/news"];
  expect(await menuIn("en")).toEqual([news]);
  const draft = await olga.call("content.save_draft", {
    ...about,
    language: "en",
    values: { headline: "Read by everybody" },
    seo: null,
    revision: null,
  });
  await olga.call("content.publish", { ...about, languages, revision: draft.revision });
  const asSiteHasIt = [news, ["About us /en/about"], ["More", "About us"]];
  expect(await menuIn("en")).toEqual(asSiteHasIt);

  let { revision } = await olga.call("content.save_draft", {
    ...storm,
    language: "en",
    values: { title: "Storm", source: "A neighbour" },
    seo: null,
    revision: null,
  });
  ({ revision } = await olga.call("content.save_draft", {
    ...storm,
    language: "fr",
    values: { title: "Tempête" },
    seo: null,
    revision,
  }));
  const online = await olga.call("content.publish", { ...storm, languages, revision });
  const entries = [
    { id: "a", label: null, to: storm, items: [] },
    {
      id: "b",
      label: { en: "Read on" },
      to: null,
      items: [
        { id: "c", label: null, to: about },
        { id: "d", label: { en: "Tickets" }, to: { address: { en: "https://tickets.example" } } },
      ],
    },
  ];
  const first = await olga.call("menus.save", { name: "main", revision: null, entries });
  // The title of the page in each language, and what staff wrote only in the first one.
  expect(await menuIn("fr")).toEqual([
    ["Tempête /fr/news/tempete"],
    ["Read on", "About us", "Tickets"],
  ]);

  // A page that is gone keeps its place for as long as somebody can bring it back.
  await olga.call("content.delete", { ...storm, revision: online.revision });
  expect(await menuIn("en")).toEqual([["Read on", "About us", "Tickets"]]);
  const kept = await olga.call("menus.list", {});
  expect(kept.menus[0]?.entries.map(({ id }) => id)).toEqual(["a", "b"]);
  expect(kept.pages).toContainEqual(expect.objectContaining({ ...storm, isDeleted: true }));
  await advanceTo(Date.now() + 31 * 86_400_000);
  const later = await openAsOwner("Oscar");
  const left = await later.call("menus.list", {});
  expect(left.menus[0]?.entries.map(({ id }) => id)).toEqual(["b"]);

  await later.call("menus.reset", { name: "main", revision: first.revision });
  expect(await menuIn("en")).toEqual(asSiteHasIt);
});

it("rejects menu entries with a third level, a missing label or an invalid destination", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner();
  const heading = { id: "a", label: { en: "More" }, to: null, items: [] };
  const visit = { id: "b", label: { en: "Visit" }, to: { address: { en: "/visit" } } };
  for (const entry of [
    { ...heading, items: [{ ...visit, items: [{ ...visit, id: "c" }] }] },
    { ...heading, label: null },
    { ...heading, to: { address: { en: "javascript:alert(1)" } } },
    { ...heading, to: { collection: "articles", id: "never" } },
  ]) {
    await expect(
      olga.call("menus.save", { name: "main", revision: null, entries: [entry] }),
    ).rejects.toMatchObject({ code: "invalid" });
  }
  expect(await menuIn("en")).toEqual([["News /en/news"]]);
});

const tickets = {
  id: "tickets",
  label: { en: "Tickets" },
  to: { address: { en: "/tickets" } },
  items: [],
};

it("keeps the published menu when an editor saves a stale revision", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner();
  await olga.call("menus.save", { name: "main", revision: null, entries: [tickets] });
  await expect(
    olga.call("menus.save", { name: "main", revision: null, entries: [] }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await menuIn("en")).toEqual([["Tickets /tickets"]]);
});

it("prevents a writer from resetting a published menu", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner();
  const { revision } = await olga.call("menus.save", {
    name: "main",
    revision: null,
    entries: [tickets],
  });
  const wes = await openAsColleague(olga, "Wes", "writer");
  await expect(wes.call("menus.reset", { name: "main", revision })).rejects.toMatchObject({
    code: "not_allowed",
  });
  expect(await menuIn("en")).toEqual([["Tickets /tickets"]]);
});

it("keeps every entry readable when the languages of the site change", async () => {
  await openSite(newspaper);
  const olga = await openAsOwner("Olga");
  const { menus } = await olga.call("menus.list", {});
  const kept = menus[0]?.entries.slice(0, 1) ?? [];
  const visit = {
    id: "visit",
    label: { fr: "Nous rendre visite" },
    to: { address: { fr: "/visite" } },
    items: [],
  };
  await olga.call("menus.save", { name: "main", revision: null, entries: [...kept, visit] });
  // English is the first language, and has none of this.
  expect(await menuIn("en")).toEqual([["News /en/news"], ["Nous rendre visite /visite"]]);

  const next = siteOf({
    languages: ["de", "fr", "en"],
    collections: newspaper.collections,
    menus: { main: { label: "Main menu" } },
  });
  const { post } = await openDeployer();
  const { remarks } = await (
    await post("/deploy/left-behind", JSON.stringify(next))
  ).json<{
    remarks: string[];
  }>();
  expect(remarks).toEqual([
    expect.stringContaining("The menu main has 2 entries without a text in de"),
  ]);
  await openSite(next);
  // An address that names the language has the new one too.
  expect(await menuIn("de", 2)).toEqual([["News /de/news"], ["Nous rendre visite /visite"]]);
});
