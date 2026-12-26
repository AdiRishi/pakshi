import { expect, it } from "vitest";

import { divideWords, type FieldDefinition, valueIn, wordsPutBack } from "../../src/index.ts";

const text = { kind: "text" } as const;
const translated = { kind: "text", translated: true } as const;
const byName = (name: string) => name;

const sections: FieldDefinition = {
  kind: "blocks",
  types: {
    hero: { heading: translated, year: { kind: "number" } },
    faq: { questions: { kind: "list", fields: { ask: translated, link: text } } },
  },
};
const hero = { id: "h", type: "hero", heading: "Welcome", year: 1904 };
const faq = {
  id: "f",
  type: "faq",
  questions: [{ id: "q", ask: "When?", link: "/when" }],
};
const read = (
  field: FieldDefinition,
  shared: Parameters<typeof valueIn>[2]["shared"],
  languages: Partial<Parameters<typeof valueIn>[2]>,
) => valueIn(field, "sections", { shared, own: {}, ...languages }, byName);

it("parts a page of sections from the words of a language, however deep they are", () => {
  const { shared, own } = divideWords(sections, [hero, faq], byName);
  expect(shared).toEqual([
    { id: "h", type: "hero", year: 1904 },
    { id: "f", type: "faq", questions: [{ id: "q", link: "/when" }] },
  ]);
  expect(own).toEqual([
    { id: "f", type: "faq", "questions:own": [{ id: "q", ask: "When?" }] },
    { id: "h", type: "hero", heading: "Welcome" },
  ]);
  // Another order is a change of what they share, and of no language.
  expect(divideWords(sections, [faq, hero], byName).own).toEqual(own);

  expect(read(sections, { sections: shared }, { own: { "sections:own": own } })).toEqual([
    hero,
    faq,
  ]);
  const french = [{ id: "h", type: "hero", heading: "Bienvenue" }];
  expect(read(sections, { sections: shared }, { own: { "sections:own": french } })).toEqual([
    { ...hero, heading: "Bienvenue" },
    { ...faq, questions: [{ id: "q", link: "/when" }] },
  ]);
});

it("keeps every word when a text in an item becomes translated, or stops being it", () => {
  const before = [{ id: "a", title: "Boats" }];
  const rows: FieldDefinition = { kind: "list", fields: { title: translated } };
  expect(read(rows, { sections: before }, { isFirst: true })).toEqual(before);
  expect(read(rows, { sections: before }, {})).toEqual([{ id: "a" }]);

  // Somebody wrote it in French first, on a site that begins with English.
  const plain: FieldDefinition = { kind: "list", fields: { title: text } };
  const french = { "sections:own": [{ id: "a", title: "Bateaux" }] };
  const all = [{}, french];
  const inFrench = [{ id: "a", title: "Bateaux" }];
  expect(read(plain, { sections: [{ id: "a" }] }, { all, isFirst: true })).toEqual(inFrench);
  expect(read(plain, { sections: [{ id: "a" }] }, { all, own: french })).toEqual(inFrench);
});

it("gives each language what it read when it gets a list of its own", () => {
  const { shared, own } = divideWords(sections, [hero, faq], byName);
  const whole: FieldDefinition = { ...sections, translated: true };
  expect(read(whole, { sections: shared }, { own: { "sections:own": own } })).toEqual([hero, faq]);

  // And back: the first language has the items, and the others their words in those that they share.
  const english = { sections: [hero] };
  const french = { sections: [{ ...hero, heading: "Bienvenue" }] };
  const all = [english, french];
  expect(read(sections, {}, { all, own: english, isFirst: true })).toEqual([hero]);
  expect(read(sections, {}, { all, own: french })).toEqual([{ ...hero, heading: "Bienvenue" }]);
});

it("brings the words of an item back with it, also of one inside a section", () => {
  const other = { id: "o", ask: "Where?", link: "/where" };
  const then = divideWords(
    sections,
    [hero, { ...faq, questions: [...faq.questions, other] }],
    byName,
  );
  const now = divideWords(
    sections,
    [
      { ...hero, heading: "Hello" },
      { ...faq, questions: [other] },
    ],
    byName,
  );
  const own = wordsPutBack(sections, now, then, byName);
  expect(read(sections, { sections: then.shared }, { own: { "sections:own": own } })).toEqual([
    { ...hero, heading: "Hello" },
    { ...faq, questions: [...faq.questions, other] },
  ]);
});
