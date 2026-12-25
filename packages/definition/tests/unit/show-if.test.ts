import { expect, it } from "vitest";

import type { Fields } from "../../src/fields/fields.ts";
import { hiddenFields } from "../../src/fields/show-if.ts";
import type { Json } from "../../src/wire/wire.ts";

const fields: Fields = {
  online: { kind: "boolean" },
  seats: { kind: "number", optional: true },
  price: { kind: "money", currency: "GBP", optional: true },
  days: { kind: "select", options: ["Mon", "Tue"], many: true },
  room: { kind: "text" },
};
const isHidden = (condition: { [field: string]: Json }, values: { [field: string]: Json } = {}) =>
  hiddenFields(fields, { room: condition }, (name) => values[name]).has("room");

it("counts a box that nobody ticked as not ticked", () => {
  expect(isHidden({ online: false })).toBe(false);
  expect(isHidden({ online: true })).toBe(true);
});

it("finds nothing below, above or in a list for a field that is empty", () => {
  expect(isHidden({ seats: { lt: 5 } })).toBe(true);
  expect(isHidden({ seats: { in: [1, 2] } })).toBe(true);
  expect(isHidden({ seats: null })).toBe(false);
  expect(isHidden({ seats: { lt: 5 } }, { seats: 4 })).toBe(false);
});

it("compares amounts and choices", () => {
  const price = { $money: [500, "GBP"] };
  expect(isHidden({ price: { gte: { $money: [500, "GBP"] } } }, { price })).toBe(false);
  expect(isHidden({ days: { has: "Tue" } }, { days: ["Mon"] })).toBe(true);
});

it("counts a field as empty while it is hidden itself", () => {
  const showIf = { seats: { online: false }, room: { seats: { gt: 1 } } };
  const read = (name: string) => (name === "seats" ? 9 : true);
  expect([...hiddenFields(fields, showIf, read)]).toEqual(["seats", "room"]);
});
