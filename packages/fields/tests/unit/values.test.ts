import { expect, it } from "vitest";

import { validateValues, type Fields } from "../../src/index.ts";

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
