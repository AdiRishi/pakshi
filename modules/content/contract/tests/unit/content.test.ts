import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import {
  ContentConfig,
  Query,
  validateConfig,
  validateValues,
  Write,
  type Fields,
} from "../../src/index.ts";

function walks(fields: Fields): ContentConfig {
  return {
    id: "content",
    locales: ["en", "fr"],
    defaultLocale: "en",
    collections: { walks: { publishing: true, fields } },
  };
}

it("rejects a field that would be overwritten when expanding an entry reference", () => {
  const config = walks({
    related: { type: "reference", collection: "walks", many: true },
    relatedIds: { type: "text" },
  });
  expect(() => validateConfig(config)).toThrow(/relatedIds/u);
});

it("requires distinct, valid storage keys on top-level fields", () => {
  const meetingPoint = { type: "text" } as const;
  const startLocation = { ...meetingPoint, key: "meetingPoint" };
  for (const fields of [
    { meetingPoint, startLocation },
    { startLocation, destination: { ...meetingPoint, key: "MeetingPoint" } },
    { startLocation: { ...meetingPoint, key: "start.location" } },
    { startLocation: { ...meetingPoint, key: "constructor" } },
    { route: { type: "group", fields: { startLocation } } },
    { route: { type: "blocks", blocks: { stop: { startLocation } } } },
  ] satisfies Fields[]) {
    expect(() => validateConfig(walks(fields))).toThrow(/walks/u);
  }
});

it("refuses a field that nobody could change", () => {
  const slug = { type: "text", readOnly: true } as const;
  expect(() => validateConfig(walks({ slug }))).toThrow("walks.slug cannot be readOnly");
});

it("rejects two locale identifiers that name the same translation", () => {
  expect(() =>
    validateConfig({ ...walks({ title: { type: "text" } }), locales: ["en", "fr-FR", "fr-fr"] }),
  ).toThrow(/distinct content locales/u);
});

it("refuses partial edit tokens instead of treating stale edits as new records", () => {
  const draft = { locale: "fr", data: { title: "Promenade" } };
  const write = Schema.is(Write);
  expect(write(draft)).toBe(true);
  expect(write({ ...draft, id: "harbour" })).toBe(false);
  expect(write({ ...draft, version: "earlier" })).toBe(false);
  expect(write({ ...draft, id: "harbour", version: "earlier" })).toBe(true);
});

it("rejects missing filter values before a query can silently broaden", () => {
  const valid = Schema.is(Query);
  expect(valid({ where: { leader: undefined } })).toBe(false);
  expect(valid({ where: { startsAt: { gte: undefined } } })).toBe(false);
  expect(valid({ where: { startsAt: { gte: "2027-02-28T08:30:00.000Z" } } })).toBe(true);
});

it("accepts partially translated drafts and returns precise field paths on publish", () => {
  const fields = {
    accessible: { type: "boolean", required: true },
    capacity: { type: "number", required: true },
    body: {
      type: "blocks",
      localized: true,
      blocks: {
        stop: { name: { type: "text", required: true } },
        directions: {
          route: { type: "group", fields: { description: { type: "text", required: true } } },
        },
      },
    },
  } satisfies Fields;
  validateConfig(Schema.decodeSync(ContentConfig)(walks(fields)));
  const data = {
    accessible: false,
    capacity: 0,
    body: [
      { type: "stop", data: {} },
      { type: "directions", data: { route: { description: " " } } },
    ],
  };
  expect(validateValues(fields, data, false)).toEqual({});
  expect(validateValues(fields, data, true)).toEqual({
    "body.0.data.name": "required",
    "body.1.data.route.description": "required",
  });
});

it("rejects unknown block types, undeclared values and invalid dates even for drafts", () => {
  const fields = {
    startsAt: { type: "datetime" },
    body: { type: "blocks", blocks: { stop: { name: { type: "text" } } } },
  } satisfies Fields;
  expect(
    validateValues(
      fields,
      {
        startsAt: "2027-02-29T08:30:00.000Z",
        body: [
          { type: "stop", data: { secret: "hidden" } },
          { type: "unknown", data: {} },
        ],
      },
      false,
    ),
  ).toEqual({
    startsAt: "invalid",
    "body.0.data.secret": "invalid",
    "body.1": "invalid",
  });
});

const richText = { body: { type: "richText", required: true } } satisfies Fields;

function linkedList(href: string) {
  const text = {
    type: "text",
    text: "Route",
    marks: [{ type: "bold" }, { type: "link", attrs: { href } }],
  };
  const item = { type: "listItem", content: [{ type: "paragraph", content: [text] }] };
  return { body: { type: "doc", content: [{ type: "bulletList", content: [item] }] } };
}

it("keeps ordinary links in formatted lists and rejects unsafe targets before preview", () => {
  expect(validateValues(richText, linkedList("/itinerary"), true)).toEqual({});
  expect(validateValues(richText, linkedList("https://example.org/map"), true)).toEqual({});
  expect(validateValues(richText, linkedList("javaScript:alert(1)"), false)).toEqual({
    body: "invalid",
  });
});

it("prevents storing unsupported rich text attributes or publishing empty paragraphs", () => {
  const injected = { type: "paragraph", attrs: { onclick: "alert(1)" } };
  expect(validateValues(richText, { body: { type: "doc", content: [injected] } }, false)).toEqual({
    body: "invalid",
  });
  const empty = { body: { type: "doc", content: [{ type: "paragraph" }] } };
  expect(validateValues(richText, empty, false)).toEqual({});
  expect(validateValues(richText, empty, true)).toEqual({ body: "required" });
});
