import { expect, it } from "vitest";

import {
  divideWords,
  type FieldDefinition,
  type InLanguages,
  valueIn,
  wordsPutBack,
} from "../../src/index.ts";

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
  shared: InLanguages["shared"],
  languages: Partial<InLanguages>,
) => valueIn(field, "sections", { shared, own: {}, ...languages }, byName);

it("keeps translations attached to section IDs across reordering", () => {
  const { shared, own } = divideWords(sections, [hero, faq], byName);
  expect(shared).toEqual([
    { id: "h", type: "hero", year: 1904 },
    { id: "f", type: "faq", questions: [{ id: "q", link: "/when" }] },
  ]);
  expect(own).toEqual([
    { id: "f", type: "faq", "questions:own": [{ id: "q", ask: "When?" }] },
    { id: "h", type: "hero", heading: "Welcome" },
  ]);
  const reordered = divideWords(sections, [faq, hero], byName);
  expect(reordered.own).toEqual(own);

  expect(read(sections, { sections: shared }, { own: { "sections:own": own } })).toEqual([
    hero,
    faq,
  ]);
  const french = [{ id: "h", type: "hero", heading: "Bienvenue" }];
  expect(
    read(sections, { sections: reordered.shared }, { own: { "sections:own": french } }),
  ).toEqual([
    { ...faq, questions: [{ id: "q", link: "/when" }] },
    { ...hero, heading: "Bienvenue" },
  ]);
});

it("assigns an existing title to the first language when translation starts", () => {
  const before = [{ id: "a", title: "Boats" }];
  const rows: FieldDefinition = { kind: "list", fields: { title: translated } };
  expect(read(rows, { sections: before }, { isFirst: true })).toEqual(before);
  expect(read(rows, { sections: before }, {})).toEqual([{ id: "a" }]);
});

it("uses the first available title when translation stops and English is blank", () => {
  const plain: FieldDefinition = { kind: "list", fields: { title: text } };
  const french = { "sections:own": [{ id: "a", title: "Bateaux" }] };
  const all = [{}, french];
  const inFrench = [{ id: "a", title: "Bateaux" }];
  expect(read(plain, { sections: [{ id: "a" }] }, { all, isFirst: true })).toEqual(inFrench);
  expect(read(plain, { sections: [{ id: "a" }] }, { all, own: french })).toEqual(inFrench);
});

it("preserves nested translations when each language gets its own sections", () => {
  const { shared, own } = divideWords(sections, [hero, faq], byName);
  const whole: FieldDefinition = { ...sections, translated: true };
  expect(read(whole, { sections: shared }, { own: { "sections:own": own } })).toEqual([hero, faq]);
});

it("uses the first language's layout and each language's heading when sections become shared", () => {
  const english = { sections: [hero] };
  const french = { sections: [{ ...hero, year: 2001, heading: "Bienvenue" }] };
  const all = [english, french];
  expect(read(sections, {}, { all, own: english, isFirst: true })).toEqual([hero]);
  expect(read(sections, {}, { all, own: french })).toEqual([{ ...hero, heading: "Bienvenue" }]);
});

it("restores a deleted question without undoing a newer heading", () => {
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
