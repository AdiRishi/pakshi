import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import { fieldPathForClick } from "../../../src/content/preview-target.ts";

const fields: Fields = {
  title: { kind: "text" },
  author: { kind: "text" },
  photo: { kind: "image" },
  sections: {
    kind: "blocks",
    types: {
      words: { heading: { kind: "text" }, body: { kind: "richText" } },
      quote: { words: { kind: "text" } },
    },
  },
};
const values = {
  title: "Indigo at the river",
  author: "Meera",
  photo: { $image: { id: "f00d", url: "/files/f00d", alt: "" } },
  sections: [
    { id: "a", type: "quote", words: "Blue takes a week." },
    {
      id: "b",
      type: "words",
      heading: "At the river",
      body: { $text: { document: {}, plain: "The cloth goes in twice.\nThen it dries." } },
    },
  ],
};

it.each([
  { texts: ["AT THE\nRIVER"], image: null, path: "sections.2.heading" },
  { texts: ["Then it dries."], image: null, path: "sections.2.body" },
  { texts: ["dries", "Then it dries."], image: null, path: "sections.2.body" },
  { texts: ["By Meera, today"], image: null, path: "author" },
  { texts: [], image: "https://site.example/files/f00d?width=800", path: "photo" },
  { texts: ["Subscribe to our letter"], image: null, path: undefined },
  { texts: ["Indigo at the river"], image: "https://site.example/logo.svg", path: undefined },
])("finds the field of $texts and $image", ({ path, ...click }) => {
  expect(fieldPathForClick({ pakshi: "pressed", ...click }, fields, values, entry)).toBe(path);
});

const repeated = {
  sections: [
    { id: "top", type: "words", heading: "Book now" },
    { id: "bottom", type: "words", heading: "Book now" },
  ],
};
const click = { pakshi: "pressed" as const, texts: ["Book now"], image: null };
const entry = { id: "home", language: "en" };
const second = { ...click, field: ["home", "en", "sections", "bottom", "heading"] };

it("follows the second booking button through a reorder and stops when it is removed", () => {
  expect(fieldPathForClick(second, fields, repeated, entry)).toBe("sections.2.heading");
  expect(
    fieldPathForClick(second, fields, { sections: repeated.sections.toReversed() }, entry),
  ).toBe("sections.1.heading");
  expect(
    fieldPathForClick(second, fields, { sections: repeated.sections.slice(0, 1) }, entry),
  ).toBeUndefined();
});

it("does not guess between identical buttons or follow a different translation", () => {
  expect(fieldPathForClick(click, fields, repeated, entry)).toBeUndefined();
  expect(fieldPathForClick(second, fields, repeated, { ...entry, language: "fr" })).toBeUndefined();
});

it("opens the correct Tiptap block after an image and a second quote with the same words", () => {
  const fields: Fields = {
    body: { kind: "richText", blocks: { quote: { credit: { kind: "text" } } } },
  };
  const quote = (id: string) => ({
    type: "block",
    attrs: { block: "quote", id, values: { credit: "Mira" } },
  });
  const content = [
    { type: "image", attrs: { image: null } },
    quote("intro"),
    { type: "blockquote", content: [quote("closing")] },
  ];
  const values = { body: { $text: { document: { type: "doc", content }, plain: "" } } };
  const click = {
    pakshi: "pressed" as const,
    field: ["home", "en", "body", "closing", "credit"],
  };
  expect(fieldPathForClick(click, fields, values, entry)).toBe("body.3.credit");
});
