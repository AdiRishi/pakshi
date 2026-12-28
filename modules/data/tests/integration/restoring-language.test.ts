import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import type { Row } from "../../src/contract/index.ts";
import { collection, openSite, siteOf } from "../site.ts";

const shared = { kind: "text" } as const;
const words = { ...shared, translated: true } as const;
const courses = (name: Fields[string]): Fields[string] => ({
  kind: "list",
  fields: { name, year: { kind: "number" } },
});
const siteWith = (fields: Fields) =>
  siteOf({ pages: collection("content", fields) }, { languages: ["en", "fr"] });

/** One page, and what an editor does with it. Each version is the draft that they published. */
async function openPage(fields: Fields) {
  const { staff, release } = await openSite(siteWith(fields));
  const page = { collection: "pages", id: "one" };
  const open = async () => staff("content.open", page);
  const revision = async () => (await open()).state?.revision ?? "";
  return {
    release: async (next: Fields) => release(siteWith(next)),
    first: async (values: Row) =>
      staff("content.save_draft", { ...page, language: "en", values, seo: null, revision: null }),
    save: async (language: string, values: Row) =>
      staff("content.save_draft", {
        ...page,
        language,
        values,
        seo: null,
        revision: await revision(),
      }),
    publish: async (...languages: readonly string[]) =>
      staff("content.publish", { ...page, languages, revision: await revision() }),
    state: async () => (await open()).state,
    restore: async (number: number, language: string) =>
      staff("content.restore_version", { ...page, number, language, revision: await revision() }),
    online: async () => {
      const input = { ...page, revision: await revision() };
      const { languages } = await staff("content.online", input);
      return languages.map(({ values }) => values);
    },
    discard: async () => staff("content.discard", { ...page, revision: await revision() }),
    draft: async () => {
      const { languages } = await open();
      return languages.map(({ values }) => values);
    },
  };
}

it("brings back an English title from before titles had languages", async () => {
  const page = await openPage({ title: shared, place: shared });
  await page.first({ title: "Open day", place: "Hall" });
  await page.publish("en", "fr");

  await page.release({ title: words, place: shared });
  await page.save("en", { title: "Summer fair", place: "Garden" });
  await page.save("fr", { title: "Fête d'été" });
  await page.restore(1, "en");
  expect(await page.draft()).toEqual([
    { title: "Open day", place: "Garden" },
    { title: "Fête d'été", place: "Garden" },
  ]);
});

it("brings back the words in sections from before they had languages, and leaves the sections", async () => {
  const sections = (name: Fields[string]): Fields[string] => ({
    kind: "blocks",
    types: {
      course: { name, year: { kind: "number" }, lessons: { kind: "list", fields: { name } } },
    },
  });
  const course = (id: string, name: string | null, year: number, lesson: string | null) => ({
    id,
    type: "course",
    name,
    year,
    lessons: [{ id: `${id}1`, name: lesson }],
  });
  const page = await openPage({ sections: sections(shared) });
  await page.first({ sections: [course("a", "Boats", 1904, "Knots")] });
  await page.publish("en", "fr");

  await page.release({ sections: sections(words) });
  await page.save("en", {
    sections: [course("b", "Sails", 2027, "Wind"), course("a", "Rowing", 2026, "Oars")],
  });
  const french = [course("b", "Voiles", 2027, "Vent"), course("a", "Aviron", 2026, "Rames")];
  await page.save("fr", { sections: french });
  await page.restore(1, "en");
  // The version doesn't know the newer section, so it has no words for it.
  expect(await page.draft()).toEqual([
    { sections: [course("b", null, 2027, null), course("a", "Boats", 2026, "Knots")] },
    { sections: french },
  ]);
});

it("leaves a list to the language that has only read it, once each has its own", async () => {
  const inEach: Fields = { courses: courses(words) };
  const page = await openPage(inEach);
  await page.first({ courses: [{ id: "a", name: "Boats", year: 1904 }] });
  await page.publish("en");
  await page.save("en", { courses: [{ id: "a", name: "Rowing", year: 2026 }] });

  await page.release({
    courses: { kind: "list", translated: true, fields: { name: shared, year: { kind: "number" } } },
  });
  const [, french] = await page.draft();
  await page.restore(1, "en");
  expect(await page.draft()).toEqual([
    { courses: [{ id: "a", name: "Boats", year: 1904 }] },
    french,
  ]);
});

it("keeps what all languages share now, where the version still had it in each", async () => {
  const page = await openPage({ title: words, place: words });
  await page.first({ title: "Open day", place: "Hall" });
  await page.publish("en");
  await page.save("en", { title: "Summer fair", place: "Garden" });

  await page.release({ title: words, place: shared });
  await page.restore(1, "en");
  expect(await page.draft()).toEqual([
    { title: "Open day", place: "Garden" },
    { title: null, place: "Garden" },
  ]);
});

it("restores a translation that somebody had emptied as empty", async () => {
  const page = await openPage({ title: words, note: { ...words, optional: true } });
  await page.first({ title: "Open day", note: "Bring a coat" });
  await page.save("fr", { title: "Portes ouvertes", note: null });
  await page.publish("en", "fr");
  await page.save("fr", { title: "Fête", note: "Prenez un manteau" });
  await page.restore(1, "fr");
  expect(await page.draft()).toEqual([
    { title: "Open day", note: "Bring a coat" },
    { title: "Portes ouvertes", note: null },
  ]);
});

it("still reads what is online, where a field has stopped having languages", async () => {
  const page = await openPage({ title: words, place: words });
  await page.first({ title: "Open day", place: "Hall" });
  await page.save("fr", { title: "Portes ouvertes", place: "Salle" });
  await page.publish("en", "fr");
  await page.release({ title: words, place: shared });
  await page.save("en", { title: "Summer fair", place: "Garden" });
  expect(await page.online()).toEqual([
    { title: "Open day", place: "Hall" },
    { title: "Portes ouvertes", place: "Hall" },
  ]);
});

it("asks nobody to publish English again when French takes a course out after such a release", async () => {
  const page = await openPage({ title: shared, courses: courses(words) });
  const boats = { id: "a", name: "Boats", year: 1904 };
  await page.first({ title: "Open day", courses: [boats, { id: "b", name: "Sails", year: 2027 }] });
  await page.save("fr", {
    courses: [
      { ...boats, name: "Bateaux" },
      { id: "b", name: "Voiles", year: 2027 },
    ],
  });
  await page.publish("en", "fr");

  await page.release({ title: words, courses: courses(words) });
  await page.save("fr", { title: "Portes ouvertes", courses: [{ ...boats, name: "Bateaux" }] });
  await page.publish("fr");
  expect(await page.state()).toMatchObject({ rewritten: [] });
  expect(await page.online()).toMatchObject([
    { title: "Open day", courses: [boats] },
    { title: "Portes ouvertes", courses: [{ ...boats, name: "Bateaux" }] },
  ]);
});

it("reads the words that French visitors still see in sections, and none that they never saw", async () => {
  const lessons = (more: { readonly translated?: true }): Fields[string] => ({
    kind: "blocks",
    types: {
      course: {
        lessons: {
          kind: "list",
          fields: { name: { ...shared, ...more }, note: { ...shared, optional: true, ...more } },
        },
      },
    },
  });
  const course = (name: string | null, note: string | null) => [
    { id: "a", type: "course", lessons: [{ id: "a1", name, note }] },
  ];
  const optional = { ...words, optional: true } as const;
  const page = await openPage({ sections: lessons({}), motto: { ...shared, optional: true } });
  await page.first({ sections: course("Knots", "Bring rope"), motto: "Row well" });
  await page.publish("en", "fr");

  await page.release({ sections: lessons({ translated: true }), motto: optional });
  await page.save("en", { sections: course("Sails", null) });
  await page.publish("en");
  expect(await page.online()).toMatchObject([
    { sections: course("Sails", null), motto: "Row well" },
    { sections: course("Knots", "Bring rope"), motto: "Row well" },
  ]);

  // The version of French still has the old motto beside it, which was only ever English since.
  await page.save("fr", { sections: course("Noeuds", null) });
  await page.publish("fr");
  expect(await page.online()).toMatchObject([
    { sections: course("Sails", null), motto: "Row well" },
    { sections: course("Noeuds", null), motto: null },
  ]);
});

it("reads a name in a list as the last language to publish it left it for all", async () => {
  const page = await openPage({ title: words, courses: courses(shared) });
  await page.first({ title: "Open day", courses: [{ id: "a", name: "Boats", year: 1904 }] });
  await page.save("fr", { title: "Portes ouvertes" });
  await page.publish("en", "fr");
  // French visitors and English ones read the new name, and only the version of French has it.
  await page.save("en", {
    courses: [
      { id: "a", name: "Rowing", year: 1904 },
      { id: "b", name: "Sails", year: 2027 },
    ],
  });
  await page.publish("fr");

  await page.release({ title: words, courses: courses(words) });
  await page.save("fr", {
    courses: [
      { id: "a", name: "Aviron", year: 1904 },
      { id: "b", name: "Voiles", year: 2027 },
    ],
  });
  await page.publish("fr");
  expect(await page.online()).toMatchObject([
    { courses: [{ name: "Rowing" }, { name: "Sails" }] },
    { courses: [{ name: "Aviron" }, { name: "Voiles" }] },
  ]);
});

it("discards to the live French text and leaves English, which nobody has published", async () => {
  const page = await openPage({ title: words, courses: courses(shared) });
  await page.first({ title: "Open day", courses: [{ id: "a", name: "Boats", year: 1904 }] });
  await page.save("fr", { title: "Portes ouvertes" });
  await page.publish("fr");

  await page.release({ title: words, courses: courses(words) });
  await page.save("en", { courses: [{ id: "a", name: "Rowing", year: 1904 }] });
  await page.save("fr", { courses: [{ id: "a", name: "Aviron", year: 1904 }] });
  await page.discard();
  expect(await page.draft()).toMatchObject([
    { title: "Open day", courses: [{ name: "Rowing" }] },
    { title: "Portes ouvertes", courses: [{ name: "Boats" }] },
  ]);
});

it.each([
  { saved: "nobody", next: undefined },
  { saved: "an editor of French", next: { language: "fr", values: { title: "Fête" } } },
  { saved: "an editor of English", next: { language: "en", values: { title: "Open day" } } },
])(
  "keeps the unpublished English draft when discarding after a release, once $saved has saved",
  async ({ next }) => {
    const page = await openPage({ title: words, motto: shared, courses: courses(shared) });
    const course = (name: string) => [{ id: "a", name, year: 1904 }];
    await page.first({ title: "Open day", motto: "Row well", courses: course("Boats") });
    await page.save("fr", { title: "Portes ouvertes" });
    await page.publish("fr");
    await page.save("en", { motto: "Row fast", courses: course("Rowing") });

    await page.release({ title: words, motto: words, courses: courses(words) });
    if (next) await page.save(next.language, next.values);
    await page.discard();
    expect(await page.draft()).toEqual([
      { title: "Open day", motto: "Row fast", courses: course("Rowing") },
      { title: "Portes ouvertes", motto: "Row well", courses: course("Boats") },
    ]);
  },
);
