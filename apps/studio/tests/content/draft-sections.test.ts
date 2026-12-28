import type { Fields } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { expect, it } from "vitest";

import { Draft, type Opened } from "../../src/content/draft.ts";

const fields: Fields = {
  sections: {
    kind: "list",
    fields: { heading: { kind: "text", translated: true }, year: { kind: "number" } },
  },
};
interface Section {
  readonly id: string;
  readonly year: number;
  readonly heading?: string | null;
}
type Language = "en" | "fr";

const [old, hall] = [
  { id: "old", year: 1904 },
  { id: "hall", year: 2027 },
];
const seo = { title: null, description: null, image: null };

/** A page in the Runtime, which keeps the words of each language apart from the sections. */
function openPage() {
  let sections: readonly Section[] = [old, hall];
  const words = {
    en: new Map([
      ["old", "Then"],
      ["hall", "Our hall"],
    ]),
    fr: new Map([
      ["old", "Avant"],
      ["hall", "Notre salle"],
    ]),
  };
  let number = 1;
  const inLanguage = (language: Language) =>
    sections.map((one) => ({ ...one, heading: words[language].get(one.id) ?? null }));
  const save = (language: Language, sent: readonly Section[]) => {
    number += 1;
    sections = sent.map(({ id, year }) => ({ id, year }));
    for (const { id, heading } of sent) if (heading) words[language].set(id, heading);
  };
  const state = () => ({
    revision: String(number),
    draftRevision: String(number),
    published: [],
    changed: [],
    rewritten: [],
    lacking: [],
    scheduled: null,
    offline: null,
    publishedAt: null,
    review: null,
    problem: null,
    lastStep: null,
    updatedAt: number,
    updatedBy: "Olga",
  });
  const read = (): Opened => ({
    state: state(),
    languages: (["en", "fr"] as const).map((language) => ({
      language,
      values: { sections: inLanguage(language) },
      seo,
      seoFromEntry: seo,
    })),
    addresses: [],
    tree: null,
    actions: [],
    described: {},
    titles: [],
  });
  let isCut = false;
  const answers = {
    "content.open": read,
    "content.save_draft": (input: {
      language: Language;
      values: { sections: readonly Section[] };
      revision: string;
    }) => {
      if (input.revision !== String(number))
        throw new StaffRefusal({ _tag: "Refusal", code: "condition", message: "It has changed." });
      save(input.language, input.values.sections);
      if (isCut) {
        isCut = false;
        throw new Error("The answer got lost.");
      }
      return state();
    },
  };
  const draft = new Draft(
    {
      // SAFETY: A draft only makes these two calls.
      client: {
        call: async (name: keyof typeof answers, input: never) => answers[name](input),
      } as never,
      collection: "pages",
      id: "one",
      fields,
      start: {},
      firstLanguage: "en",
      onSaved: () => {},
    },
    read(),
  );
  const loseNextAnswer = () => {
    isCut = true;
  };
  return { draft, inLanguage, colleagueSaves: save, loseNextAnswer };
}

it("saves the words of one language, and a new section for all of them", async () => {
  const { draft, inLanguage } = openPage();
  const visit = { id: "visit", year: 2028, heading: "Venir" };
  draft.write("sections", "fr", [
    visit,
    { ...old, heading: "Jadis" },
    { ...hall, heading: "Salle" },
  ]);
  expect(await draft.save()).toBe(true);
  expect(inLanguage("fr").map(({ heading }) => heading)).toEqual(["Venir", "Jadis", "Salle"]);
  expect(inLanguage("en")).toEqual([
    { ...visit, heading: null },
    { ...old, heading: "Then" },
    { ...hall, heading: "Our hall" },
  ]);
  expect(draft.isUnsaved).toBe(false);
});

it("joins what two people did to the sections in two languages", async () => {
  const { draft, inLanguage, colleagueSaves } = openPage();
  colleagueSaves("en", [
    { ...hall, year: 2028, heading: "Our new hall" },
    { ...old, heading: "Then" },
    { id: "visit", year: 2028, heading: "Visit us" },
  ]);
  draft.write("sections", "fr", [
    { ...old, year: 1905, heading: "Jadis" },
    { ...hall, heading: "Notre salle" },
  ]);
  expect(await draft.save()).toBe(true);
  expect(draft.read().clash).toBeNull();
  expect(inLanguage("fr")).toEqual([
    { ...hall, year: 2028, heading: "Notre salle" },
    { ...old, year: 1905, heading: "Jadis" },
    { id: "visit", year: 2028, heading: null },
  ]);
  expect(inLanguage("en").map(({ heading }) => heading)).toEqual([
    "Our new hall",
    "Then",
    "Visit us",
  ]);
});

it("asks before the words that somebody wrote go with a section", async () => {
  const { draft, inLanguage, colleagueSaves } = openPage();
  colleagueSaves("en", [{ ...old, heading: "Then" }]);
  draft.write("sections", "fr", [
    { ...old, heading: "Avant" },
    { ...hall, heading: "La nouvelle salle" },
  ]);
  expect(await draft.save()).toBe(false);
  expect(draft.read().clash).toEqual({ by: "Olga", keys: ["shared/sections"] });
  draft.choose("shared/sections", "mine");
  expect(await draft.save()).toBe(true);
  expect(inLanguage("fr").map(({ heading }) => heading)).toEqual(["Avant", "La nouvelle salle"]);
  expect(inLanguage("en").map(({ heading }) => heading)).toEqual(["Then", "Our hall"]);
});

it("puts a section back with the words of every language", async () => {
  const { draft, inLanguage } = openPage();
  const before = draft.read().saved;
  draft.write("sections", "en", [{ ...old, heading: "Then" }]);
  await draft.save();
  draft.putBack("shared/sections", before);
  expect(await draft.save()).toBe(true);
  expect(inLanguage("en")).toEqual([
    { ...old, heading: "Then" },
    { ...hall, heading: "Our hall" },
  ]);
  expect(inLanguage("fr")[1]).toEqual({ ...hall, heading: "Notre salle" });
});

it("takes back what the Runtime saved without an answer", async () => {
  const { draft, inLanguage, colleagueSaves, loseNextAnswer } = openPage();
  const said = (first: string) => [
    { ...old, heading: first },
    { ...hall, heading: "Notre salle" },
  ];
  const headings = () => inLanguage("fr").map(({ heading }) => heading);
  draft.write("sections", "fr", said("Jadis"));
  loseNextAnswer();
  expect(await draft.save()).toBe(false);
  expect(headings()).toEqual(["Jadis", "Notre salle"]);
  // Nothing looks changed any more, and the page still has to ask what the Runtime has.
  draft.write("sections", "fr", said("Avant"));
  expect(await draft.save()).toBe(true);
  expect(headings()).toEqual(["Avant", "Notre salle"]);

  draft.write("sections", "fr", said("Jadis"));
  loseNextAnswer();
  await draft.save();
  colleagueSaves("fr", [
    { ...old, heading: "Jadis" },
    { ...hall, heading: "La salle d'Olga" },
  ]);
  draft.write("sections", "fr", said("Avant"));
  expect(await draft.save()).toBe(true);
  expect(headings()).toEqual(["Avant", "La salle d'Olga"]);
});
