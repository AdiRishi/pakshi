import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { openDraft, publish, saveDraft } from "../../src/index.ts";
import { findUnfinished } from "../../src/previews/previews.ts";
import { listEntries } from "../../src/studio/entries/list.ts";
import { openEntry } from "../../src/studio/entries/open.ts";
import { collection, openSite, siteOf } from "../site.ts";

const translated = true;
const words = { kind: "text", translated } as const;
const hero: Fields = { heading: words, year: { kind: "number" } };
const faq: Fields = {
  questions: { kind: "list", fields: { ask: words, answer: { ...words, optional: true } } },
};

const siteWith = (
  sections: Fields[string],
  languages: readonly [string, ...string[]] = ["en", "fr"],
) => siteOf({ pages: collection("content", { title: { kind: "text" }, sections }) }, { languages });
const blocks: Fields[string] = {
  kind: "blocks",
  types: { hero, faq, photo: { credit: { kind: "text" } } },
};

/** One page, and what staff do with it in Studio. */
async function openPage(
  sections: Fields[string] = blocks,
  languages?: readonly [string, ...string[]],
) {
  const site = await openSite(siteWith(sections, languages));
  const page = { collection: "pages", id: "one" };
  let revision: string | null = null;
  return {
    ...site,
    save: async (language: string, values: Row) => {
      const draft = { ...page, language, values, seo: {}, revision };
      ({ revision } = await site.during(saveDraft(draft)));
    },
    publish: async (...languages: readonly string[]) => {
      await site.during(publish({ ...page, languages, revision: revision ?? "" }));
      const { state } = await site.during(openEntry(page));
      revision = state?.revision ?? null;
    },
    draft: async (language: string) => {
      const { languages } = await site.during(openEntry(page));
      return languages.find((one) => one.language === language)?.values["sections"];
    },
    online: async (language: string) =>
      (await site.get("pages", "one", { language }))?.["sections"],
    leftOut: (...languages: readonly string[]) =>
      site.staff("content.left_out", { ...page, languages, revision: revision ?? "" }),
    unfinished: (language: string) => site.during(findUnfinished({ ...page, language })),
    state: async () => (await site.during(openEntry(page))).state,
    missingIn: async (language: string) => {
      const { items } = await site.during(
        listEntries({
          collection: "pages",
          language,
          show: { missingIn: language },
          search: null,
          where: {},
          orderBy: [],
          limit: 10,
          cursor: null,
        }),
      );
      return items.map(({ id }) => id);
    },
  };
}

const opening = { id: "opening", type: "hero", year: 1904 };
const hall = { id: "hall", type: "hero", year: 2027 };

it("shares the sections of a page, and gives each language its own words in them", async () => {
  const page = await openPage();
  // Written in French first, on a site that begins with English.
  await page.save("fr", { title: "Us", sections: [{ ...opening, heading: "Bienvenue" }] });
  expect(await page.draft("en")).toEqual([{ ...opening, heading: null }]);
  await page.save("en", { sections: [{ ...opening, heading: "Welcome" }] });
  await page.save("fr", {
    sections: [
      { ...hall, heading: "Notre salle" },
      { ...opening, year: 1905, heading: "Bienvenue" },
    ],
  });
  // The new one, the new order and the new year are in English too, and its words are as they were.
  expect(await page.draft("en")).toEqual([
    { ...hall, heading: null },
    { ...opening, year: 1905, heading: "Welcome" },
  ]);
  expect((await page.unfinished("en")).paths).toEqual(["sections.1.heading"]);

  // Whoever takes one out and brings it back finds the words of the other language again.
  const left = { ...opening, year: 1905, heading: "Welcome" };
  await page.save("en", { sections: [left] });
  expect(await page.draft("fr")).toEqual([{ ...left, heading: "Bienvenue" }]);
  await page.save("en", { sections: [left, { ...hall, heading: "Our hall" }] });
  expect(await page.draft("fr")).toEqual([
    { ...left, heading: "Bienvenue" },
    { ...hall, heading: "Notre salle" },
  ]);
});

it("keeps each course's translation when a stale save would undo the new order", async () => {
  const site = await openSite(
    siteWith({ kind: "list", fields: { room: { kind: "text" }, button: words } }),
  );
  const page = { collection: "pages", id: "classes" };
  const save = (language: string, revision: string | null, values: Row) =>
    site.during(saveDraft({ ...page, language, revision, values }));
  const glaze = { id: "glaze", room: "Studio A" };
  const wheel = { id: "wheel", room: "Studio B" };
  const english = await save("en", null, {
    title: "Classes",
    sections: [
      { ...glaze, button: "Book now" },
      { ...wheel, button: "Book now" },
    ],
  });
  const french = await save("fr", english.revision, {
    sections: [
      { id: "glaze", button: "Réserver un atelier" },
      { id: "wheel", button: "Réserver un tour" },
    ],
  });

  const moved = await save("en", french.revision, {
    sections: [{ id: "wheel", button: "Book a wheel" }, { id: "glaze" }],
  });
  await expect(
    save("fr", french.revision, {
      sections: [{ id: "glaze", button: "Réserver une place" }, { id: "wheel" }],
    }),
  ).rejects.toMatchObject({ code: "condition" });

  const reopened = await site.during(openDraft(page, "fr"));
  expect(reopened.revision).toBe(moved.revision);
  expect(reopened.values["sections"]).toEqual([
    { ...wheel, button: "Réserver un tour" },
    { ...glaze, button: "Réserver un atelier" },
  ]);
  expect((await site.during(openDraft(page, "en"))).values["sections"]).toEqual([
    { ...wheel, button: "Book a wheel" },
    { ...glaze, button: "Book now" },
  ]);
});

it("refuses a retried title save after a colleague reorders the courses", async () => {
  const site = await openSite(siteWith({ kind: "list", fields: { button: words } }));
  const page = { collection: "pages", id: "classes", language: "en", seo: null };
  const glaze = { id: "glaze", button: "Book now" };
  const wheel = { id: "wheel", button: "Book now" };
  const first = await site.staff("content.save_draft", {
    ...page,
    revision: null,
    values: { title: "Classes", sections: [glaze, wheel] },
  });
  const change = { ...page, revision: first.revision, values: { title: "Winter classes" } };
  const renamed = await site.staff("content.save_draft", change);
  const moved = await site.staff("content.save_draft", {
    ...page,
    revision: renamed.revision,
    values: { sections: [wheel, glaze] },
  });

  await expect(site.staff("content.save_draft", change)).rejects.toMatchObject({
    code: "condition",
  });
  await expect(
    site.staff("content.save_draft", { ...change, revision: moved.revision }),
  ).resolves.toMatchObject({ revision: moved.revision });
});

it("keeps what all languages share when somebody only writes the words of one", async () => {
  const page = await openPage();
  await page.save("en", { title: "Us", sections: [{ ...opening, heading: "Welcome" }, hall] });
  await page.save("fr", {
    sections: [
      { type: "hero", heading: "Bienvenue" },
      { type: "hero", heading: "Notre salle", year: null },
    ],
  });
  expect(await page.draft("en")).toEqual([
    { ...opening, heading: "Welcome" },
    { ...hall, heading: null, year: null },
  ]);
  expect(await page.draft("fr")).toMatchObject([{ year: 1904, heading: "Bienvenue" }, {}]);
});

it("leaves a new section out of a page whose words nobody has published, and says so", async () => {
  const page = await openPage();
  const both = async (sections: readonly Row[], inFrench: readonly string[]) => {
    await page.save("en", { title: "Us", sections });
    const french = sections.map((one, index) => ({ ...one, heading: inFrench[index] ?? null }));
    await page.save("fr", { sections: french });
  };
  await both([{ ...opening, heading: "Welcome" }], ["Bienvenue"]);
  await page.publish("en", "fr");

  await page.save("fr", {
    sections: [
      { ...hall, heading: "Notre salle" },
      { id: "photo", type: "photo", credit: "Asha" },
      { ...opening, year: 1905, heading: "Soyez les bienvenus" },
    ],
  });
  expect(await page.leftOut("fr")).toEqual([
    "“Notre salle” isn't on the page in English yet. Its words there are missing: Heading.",
  ]);
  await page.publish("fr");
  expect(await page.online("fr")).toHaveLength(3);
  // A section without words of its own needs none, and one that was there stays with its words.
  const inEnglish = [
    { id: "photo", type: "photo", credit: "Asha" },
    { ...opening, year: 1905, heading: "Welcome" },
  ];
  expect(await page.online("en")).toEqual(inEnglish);
  expect((await page.state())?.lacking).toEqual(["en"]);
  expect(await page.missingIn("en")).toEqual(["one"]);
  expect(await page.missingIn("fr")).toEqual([]);

  // Words that are only in the draft don't go online with the other language.
  await page.save("en", {
    sections: [
      { ...hall, heading: "Our hall" },
      { id: "photo", type: "photo", credit: "Asha" },
      { ...opening, year: 1905, heading: "" },
    ],
  });
  await page.publish("fr");
  expect(await page.online("en")).toEqual(inEnglish);
  expect(await page.leftOut("fr")).toEqual([
    "“Notre salle” isn't on the page in English yet. Publish that language too, and it is.",
  ]);
  await expect(page.publish("en")).rejects.toMatchObject({
    problems: [{ path: "sections.3.heading", language: "en" }],
  });
  await page.save("en", {
    sections: [
      { ...hall, heading: "Our hall" },
      { id: "photo", type: "photo", credit: "Asha" },
      { ...opening, year: 1905, heading: "Welcome back" },
    ],
  });
  await page.publish("en");
  expect(await page.online("en")).toMatchObject([
    { heading: "Our hall" },
    { credit: "Asha" },
    { heading: "Welcome back" },
  ]);
  expect((await page.state())?.lacking).toEqual([]);
});

it("refuses to leave a page without the sections that it needs", async () => {
  const page = await openPage();
  await page.save("en", { title: "Us", sections: [{ ...opening, heading: "Welcome" }] });
  await page.save("fr", { sections: [{ ...opening, heading: "Bienvenue" }] });
  await page.publish("en", "fr");
  await page.save("fr", { sections: [{ ...hall, heading: "Notre salle" }] });
  await expect(page.publish("fr")).rejects.toMatchObject({
    problems: [{ path: "sections.1.heading", language: "en" }],
  });
  expect(await page.online("en")).toEqual([{ ...opening, heading: "Welcome" }]);
});

it("says what goes from the page in another language, and refuses to empty a list there", async () => {
  const page = await openPage();
  const [when, where] = [{ id: "when" }, { id: "where" }];
  const section = { id: "faq", type: "faq" };
  const start = { ...opening, heading: "Welcome" };
  const inEnglish = [start, { ...section, questions: [{ ...when, ask: "When?" }] }];
  const inFrench = [
    { ...opening, heading: "Bienvenue" },
    { ...section, questions: [{ ...when, ask: "Quand ?" }] },
  ];
  await page.save("en", { title: "Us", sections: inEnglish });
  await page.save("fr", { sections: inFrench });
  await page.publish("en", "fr");

  await page.save("fr", { sections: inFrench.slice(1) });
  expect(await page.leftOut("fr")).toEqual(["“Welcome” also goes from the page in English."]);
  await page.publish("fr");
  expect(await page.online("en")).toMatchObject(inEnglish.slice(1));

  await page.save("fr", {
    sections: [{ ...section, questions: [{ ...where, ask: "Où ?" }] }],
  });
  await expect(page.publish("fr")).rejects.toMatchObject({
    problems: [{ path: "sections.1.questions.1.ask", language: "en" }],
  });
});

it("counts the items that a list needs in each language", async () => {
  const pair: Fields[string] = { kind: "list", min: 2, fields: { name: words } };
  const page = await openPage(pair);
  const [oars, sails, ropes] = [{ id: "oars" }, { id: "sails" }, { id: "ropes" }];
  await page.save("en", {
    title: "Us",
    sections: [
      { ...oars, name: "Oars" },
      { ...sails, name: "Sails" },
    ],
  });
  const inFrench = [
    { ...oars, name: "Rames" },
    { ...sails, name: "Voiles" },
  ];
  await page.save("fr", { sections: inFrench });
  await page.publish("en", "fr");
  await page.save("fr", { sections: [...inFrench.slice(1), { ...ropes, name: "Cordes" }] });
  await expect(page.publish("fr")).rejects.toMatchObject({
    problems: [{ path: "sections.2.name", language: "en" }],
  });
});

it("publishes without a language that the site has dropped", async () => {
  const page = await openPage(blocks, ["en", "fr", "de"]);
  await page.save("en", { title: "Us", sections: [{ ...opening, heading: "Welcome" }] });
  await page.save("de", { sections: [{ ...opening, heading: "Willkommen" }] });
  await page.publish("en", "de");
  await page.release(siteWith(blocks));
  await page.save("en", { sections: [{ ...hall, heading: "Our hall" }] });
  await page.publish("en");
  expect(await page.online("en")).toEqual([{ ...hall, heading: "Our hall" }]);
});

it("has no group in a single whose words nobody has written in that language", async () => {
  const banner: Fields[string] = {
    kind: "group",
    fields: { heading: words, since: { kind: "number" } },
  };
  const site = await openSite(
    siteOf(
      { home: { made: "single", fields: { banner, footer: { ...banner, optional: true } } } },
      { languages: ["en", "fr"] },
    ),
  );
  const home = { collection: "home", id: "home" };
  const said = { heading: "Welcome", since: 1904 };
  const { revision } = await site.during(
    saveDraft({
      ...home,
      language: "en",
      values: { banner: said, footer: said },
      seo: {},
      revision: null,
    }),
  );
  await site.during(publish({ ...home, languages: ["en"], revision }));
  expect(await site.get("home", "home", { language: "en" })).toMatchObject({ banner: said });
  expect(await site.get("home", "home", { language: "fr" })).toMatchObject({
    banner: null,
    footer: null,
  });
});

it("shares a list inside a section, and leaves out only the question that isn't translated", async () => {
  const page = await openPage();
  const [when, where] = [{ id: "when" }, { id: "where" }];
  const section = { id: "faq", type: "faq" };
  await page.save("en", {
    title: "Us",
    sections: [{ ...section, questions: [{ ...when, ask: "When?", answer: "In May" }] }],
  });
  await page.save("fr", { sections: [{ ...section, questions: [{ ...when, ask: "Quand ?" }] }] });
  await page.publish("en", "fr");
  await page.save("fr", {
    sections: [
      {
        ...section,
        questions: [
          { ...where, ask: "Où ?" },
          { ...when, ask: "C'est quand ?" },
        ],
      },
    ],
  });
  await page.publish("fr");
  expect(await page.online("en")).toEqual([
    { ...section, questions: [{ ...when, ask: "When?", answer: "In May" }] },
  ]);
  expect(await page.leftOut("fr")).toEqual([
    "“Où ?” isn't on the page in English yet. Its words there are missing: Ask.",
  ]);
});

it("loses no words when a release translates a text in a list, or stops doing it", async () => {
  const plain: Fields[string] = { kind: "list", fields: { name: { kind: "text" } } };
  const inEach: Fields[string] = { kind: "list", fields: { name: words } };
  const page = await openPage(plain);
  await page.save("en", { title: "Us", sections: [{ id: "a", name: "Boats" }] });
  await page.publish("en", "fr");

  await page.release(siteWith(inEach));
  expect(await page.draft("en")).toEqual([{ id: "a", name: "Boats" }]);
  await page.save("fr", { sections: [{ id: "a", name: "Bateaux" }] });
  expect(await page.draft("en")).toEqual([{ id: "a", name: "Boats" }]);
  // Visitors read what they read before, until somebody publishes their language.
  await page.publish("fr");
  expect(await page.online("en")).toEqual([{ id: "a", name: "Boats" }]);

  // A second item that only the French page has goes into the one list as well.
  const both = [
    { id: "a", name: "Bateaux" },
    { id: "b", name: "Voiles" },
  ];
  await page.save("fr", { sections: both });
  await page.release(siteWith(plain));
  expect(await page.draft("fr")).toEqual([
    { id: "a", name: "Boats" },
    { id: "b", name: "Voiles" },
  ]);

  await page.release(siteWith({ ...plain, translated }));
  expect(await page.draft("fr")).toEqual(both);
  await page.save("en", { sections: [{ id: "c", name: "Oars" }] });
  expect(await page.draft("fr")).toEqual(both);
  await page.release(siteWith(inEach));
  expect(await page.draft("en")).toEqual([{ id: "c", name: "Oars" }]);
});

it("gives a language without words the list that it shows, when each gets its own", async () => {
  const photos: Fields[string] = {
    kind: "list",
    optional: true,
    fields: { photo: { kind: "text" }, caption: { ...words, optional: true } },
  };
  const page = await openPage(photos);
  await page.save("en", { title: "Us", sections: [{ id: "a", photo: "boats", caption: "Oars" }] });
  await page.publish("en", "fr");
  const own: Fields[string] = {
    kind: "list",
    optional: true,
    translated,
    fields: { photo: { kind: "text" }, caption: { kind: "text", optional: true } },
  };
  await page.release(siteWith(own));
  expect(await page.draft("fr")).toEqual([{ id: "a", photo: "boats", caption: null }]);
});
