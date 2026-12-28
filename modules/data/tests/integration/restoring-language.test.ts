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
    restore: async (number: number, language: string) =>
      staff("content.restore_version", { ...page, number, language, revision: await revision() }),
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
