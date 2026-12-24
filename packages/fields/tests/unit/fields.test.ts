import { expect, it } from "vitest";

import { checkFields, validateValues, type Fields, type Values } from "../../src/index.ts";

it("accepts an incomplete draft and names every missing answer when it is published", () => {
  const fields = {
    accessible: { type: "boolean", required: true },
    days: { type: "list", of: { type: "date" }, required: true },
    body: {
      type: "blocks",
      blocks: {
        directions: {
          route: { type: "group", fields: { description: { type: "text", required: true } } },
        },
      },
    },
  } satisfies Fields;
  const data = {
    accessible: false,
    days: [],
    body: [{ type: "directions", data: { route: { description: " " } } }],
  };
  expect(validateValues(fields, data, false)).toEqual({});
  expect(validateValues(fields, data, true)).toEqual({
    days: "required",
    "body.0.data.route.description": "required",
  });
});

it("refuses values of the wrong kind and values that no field declares, also in a draft", () => {
  const fields = {
    price: { type: "money", currency: "GBP" },
    days: { type: "list", of: { type: "date" } },
    size: { type: "select", options: ["small", "large"] },
    body: { type: "blocks", blocks: { stop: { name: { type: "text" } } } },
  } satisfies Fields;
  const data = {
    price: 4.5,
    days: ["2028-02-29", "2027-02-29"],
    size: "medium",
    body: [
      { type: "stop", data: { secret: "hidden" } },
      { type: "unknown", data: {} },
    ],
  };
  expect(validateValues(fields, data, false)).toEqual({
    price: "invalid",
    "days.1": "invalid",
    size: "invalid",
    "body.0.data.secret": "invalid",
    "body.1": "invalid",
  });
});

it("names the limit that a value breaks, also in a draft and inside a group", () => {
  const fields = {
    title: { type: "text", minLength: 3, maxLength: 5 },
    places: { type: "integer", min: 1, max: 8 },
    day: { type: "date", min: "2027-03-01" },
    price: { type: "money", currency: "GBP", min: 0 },
    visit: {
      type: "group",
      fields: { at: { type: "datetime", max: "2027-03-01T09:00:00.000Z" } },
    },
  } satisfies Fields;
  const check = (data: Values) => validateValues(fields, data, false);
  const at = (time: string) => ({ at: `2027-03-01T${time}:00.000Z` });
  expect(
    check({ title: "ab", places: 0, day: "2027-02-28", price: -1, visit: at("09:01") }),
  ).toEqual({ title: "minLength", places: "min", day: "min", price: "min", "visit.at": "max" });
  expect(check({ title: "abcdef", places: 9 })).toEqual({ title: "maxLength", places: "max" });
  expect(
    check({ title: "abc", places: 1, day: "2027-03-01", price: 0, visit: at("09:00") }),
  ).toEqual({});
  expect(check({ title: "abcde", places: 8 })).toEqual({});
  expect(check({ title: "" })).toEqual({});
});

it("refuses formatted text that could run a script on the site", () => {
  const check = (paragraph: Values) => {
    const body = { type: "doc", content: [{ type: "paragraph", ...paragraph }] };
    return validateValues({ body: { type: "richText" } }, { body }, false);
  };
  const link = (href: string) =>
    check({
      content: [{ type: "text", text: "Route", marks: [{ type: "link", attrs: { href } }] }],
    });
  expect(link("/itinerary")).toEqual({});
  expect(link("https://example.org/map")).toEqual({});
  expect(link("javaScript:alert(1)")).toEqual({ body: "invalid" });
  expect(check({ attrs: { onclick: "alert(1)" } })).toEqual({ body: "invalid" });
});

it("refuses two fields that would be stored in one place", () => {
  const text = { type: "text" } as const;
  const same = { startAt: text, start_at: text };
  for (const fields of [
    { meetingPoint: text, startLocation: { ...text, key: "meetingPoint" } },
    same,
    { route: { type: "group", fields: same } },
  ] satisfies Fields[])
    expect(() =>
      checkFields(fields, "walks", { collections: ["walks"], nestedKeys: true }),
    ).toThrow(/walks/u);
});
