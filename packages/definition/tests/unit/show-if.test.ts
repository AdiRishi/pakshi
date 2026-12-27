import { expect, it } from "vitest";

import { type CollectionDefinition, type Fields, hiddenFields } from "../../src/index.ts";
import type { Json } from "../../src/wire.ts";

const fields: Fields = {
  online: { kind: "boolean" },
  seats: { kind: "number", optional: true },
  price: { kind: "money", currency: "GBP", optional: true },
  days: { kind: "select", options: ["Mon", "Tue"], many: true },
  room: { kind: "text" },
};

const hidden = (
  showIf: NonNullable<CollectionDefinition["showIf"]>,
  values: Record<string, Json> = {},
) => hiddenFields(fields, showIf, (name) => values[name]);

it("treats an unanswered checkbox as unchecked", () => {
  expect(hidden({ room: { online: false } })).not.toContain("room");
  expect(hidden({ room: { online: true } })).toContain("room");
});

it("distinguishes an unanswered seat count from zero", () => {
  const small = { room: { seats: { lt: 5 } } };
  const limited = { room: { seats: { in: [0, 1] } } };
  expect(hidden(small)).toContain("room");
  expect(hidden(limited)).toContain("room");
  expect(hidden({ room: { seats: null } })).not.toContain("room");
  expect(hidden(small, { seats: 0 })).not.toContain("room");
  expect(hidden(limited, { seats: 0 })).not.toContain("room");
});

it("shows the room at the minimum price but not one penny below it", () => {
  const minimum = { room: { price: { gte: { $money: [500, "GBP"] } } } };
  expect(hidden(minimum, { price: { $money: [499, "GBP"] } })).toContain("room");
  expect(hidden(minimum, { price: { $money: [500, "GBP"] } })).not.toContain("room");
});

it("shows the room when Tuesday is among the selected days", () => {
  const tuesday = { room: { days: { has: "Tue" } } };
  expect(hidden(tuesday, { days: ["Mon"] })).toContain("room");
  expect(hidden(tuesday, { days: ["Mon", "Tue"] })).not.toContain("room");
});

it("ignores a saved seat count while the class is online and seats are hidden", () => {
  const showIf = { seats: { online: false }, room: { seats: { gt: 1 } } };
  expect(hidden(showIf, { online: false, seats: 9 })).toEqual(new Set());
  expect(hidden(showIf, { online: true, seats: 9 })).toEqual(new Set(["seats", "room"]));
});
