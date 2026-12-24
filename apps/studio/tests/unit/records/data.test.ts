import type { StaffCollection } from "@pakshi/staff";
import { expect, it } from "vitest";

import { newInputs, type Inputs } from "../../../src/content/inputs.ts";
import { changesBetween, filterBy, newValues, recordInputs } from "../../../src/records/data.ts";

const bookings = {
  name: "bookings",
  label: "Bookings",
  actions: [],
  fields: {
    name: { type: "text", required: true },
    walk: { type: "reference", collection: "walks" },
    deposit: { type: "money", currency: "GBP" },
    day: { type: "date" },
    places: { type: "integer" },
    status: { type: "select", options: ["new", "paid"] },
    dogs: { type: "list", of: { type: "text" } },
  },
} satisfies StaffCollection;

const record = {
  id: "b1",
  version: "v1",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  name: "Mina",
  walkId: "harbour",
  deposit: 450,
  day: "2027-03-04",
  places: 2,
  status: "new",
  dogs: ["Rex", "Pip"],
};

function type(inputs: Inputs, name: "deposit" | "day" | "dogs", value: string): Inputs {
  const input = inputs[name];
  if (input?.type !== "money" && input?.type !== "date" && input?.type !== "list")
    throw new Error("Not a typed field.");
  return { ...inputs, [name]: { ...input, value } };
}

it("sends nothing for a record staff opened and left alone", () => {
  const inputs = recordInputs(bookings, record);
  expect(changesBetween(inputs, inputs)).toEqual({});
});

it("sends only the edited fields, with money in pence and a cleared field as null", () => {
  const before = recordInputs(bookings, record);
  let after = type(before, "deposit", "12.5");
  after = type(after, "day", "");
  after = type(after, "dogs", "Rex\n\nBo ");
  expect(changesBetween(before, after)).toEqual({ deposit: 1250, day: null, dogs: ["Rex", "Bo"] });
});

it("starts a form with the defaults and keeps one that staff cleared empty", () => {
  const inputs = newInputs({
    name: { type: "text" },
    deposit: { type: "money", currency: "GBP", default: 450 },
  });
  expect(newValues(inputs)).toEqual({ deposit: 450 });
  expect(newValues(type(inputs, "deposit", ""))).toEqual({ deposit: null });
});

it("finds a date from that day on and any other value exactly", () => {
  const inputs = recordInputs(bookings, record);
  function filter(name: keyof typeof bookings.fields) {
    const input = inputs[name];
    return input && filterBy(name, input);
  }
  expect(filter("day")).toEqual({ day: { gte: "2027-03-04" } });
  expect(filter("status")).toEqual({ status: "new" });
  expect(filter("walk")).toEqual({ walk: "harbour" });
  expect(filter("deposit")).toEqual({ deposit: 450 });
});
