import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { publish, saveDraft } from "../../src/index.ts";
import { findLeftOut, findUnfinished } from "../../src/previews/previews.ts";
import { listEntries } from "../../src/studio/entries/list.ts";
import { openEntry } from "../../src/studio/entries/open.ts";
import { collection, openSite, siteOf } from "../site.ts";

const translated = true;
const words = { kind: "text", translated } as const;
const hero: Fields = { heading: words, year: { kind: "number" } };
const faq: Fields = {
  questions: { kind: "list", fields: { ask: words, answer: { ...words, optional: true } } },
};

const siteWith = (sections: Fields[string]) =>
  siteOf(
    { pages: collection("content", { title: { kind: "text" }, sections }) },
    { languages: ["en", "fr"] },
  );
const blocks: Fields[string] = {
  kind: "blocks",
  types: { hero, faq, photo: { credit: { kind: "text" } } },
};

/** One page, and what staff do with it in Studio. */
async function openPage(sections: Fields[string] = blocks) {
  const site = await openSite(siteWith(sections));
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
    leftOut: (...languages: readonly string[]) => site.during(findLeftOut({ ...page, languages })),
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
