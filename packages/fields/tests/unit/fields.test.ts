import { expect, it } from "vitest";

import { checkFields, validateValues, withDefaults, type Fields } from "../../src/index.ts";
import { decodeValues, encodeValues } from "../../src/site.ts";

const fields = {
  places: { type: "integer", required: true },
  price: { type: "money", currency: "GBP" },
  day: { type: "date" },
  size: { type: "select", options: ["small", "large"] },
  days: { type: "list", of: { type: "date" }, required: true },
} satisfies Fields;

it("names plain and listed values of the wrong kind", () => {
  expect(
    validateValues(
      fields,
      { places: 2.5, price: 4.5, day: "2027-02-29", size: "medium", days: ["2027-01-04", "soon"] },
      true,
    ),
  ).toEqual({
    places: "invalid",
    price: "invalid",
    day: "invalid",
    size: "invalid",
    "days.1": "invalid",
  });
  expect(validateValues(fields, { days: [] }, true)).toEqual({
    places: "required",
    days: "required",
  });
});

it("treats undefined as missing and keeps dates inside groups and lists as dates", () => {
  const at = new Date("2027-01-04T09:00:00.000Z");
  const encoded = encodeValues({
    note: undefined,
    cleared: null,
    visit: { at, room: undefined },
    slots: [at],
  });
  expect(encoded).toEqual({
    cleared: null,
    visit: { at: "2027-01-04T09:00:00.000Z" },
    slots: ["2027-01-04T09:00:00.000Z"],
  });
  expect(
    decodeValues(
      {
        cleared: { type: "text" },
        visit: { type: "group", fields: { at: { type: "datetime" } } },
        slots: { type: "list", of: { type: "datetime" } },
      },
      encoded,
    ),
  ).toEqual({ visit: { at }, slots: [at] });
});

it("fills in a default only where no answer was given", () => {
  const visit = {
    status: { type: "select", options: ["booked", "cancelled"], required: true, default: "booked" },
    minutes: { type: "integer", default: 0 },
    reminder: { type: "boolean", default: false },
    note: { type: "text" },
  } satisfies Fields;
  expect(withDefaults(visit, {})).toEqual({ status: "booked", minutes: 0, reminder: false });
  const answered = { status: "cancelled", minutes: null, reminder: true };
  expect(withDefaults(visit, answered)).toEqual(answered);
});

it.each([
  [{ type: "select", options: ["booked"], default: "arrived" }, /visits\.field cannot use/u],
  [{ type: "integer", default: 1.5 }, /visits\.field cannot use/u],
  [{ type: "date", default: "tomorrow" }, /visits\.field cannot use/u],
  [{ type: "text", required: true, default: " " }, /visits\.field cannot use/u],
  [{ type: "text", unique: true, default: "one" }, /unique/u],
  [{ type: "group", fields: { size: { type: "text", default: "one" } } }, /top-level/u],
] satisfies [Fields[string], RegExp][])(
  "refuses a default that cannot work: %o",
  (field, reason) => {
    expect(() => checkFields({ field }, "visits", { collections: [] })).toThrow(reason);
  },
);
