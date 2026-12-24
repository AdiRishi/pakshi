import type { PageEntry } from "@pakshi/staff";
import { expect, it } from "vitest";

import { changesBetween, rowInputs } from "../../../src/pages/data.ts";

const bookings = {
  fields: {
    name: { type: "text", required: true },
    deposit: { type: "money", currency: "GBP" },
    day: { type: "date" },
  },
} satisfies Pick<PageEntry, "fields">;

it("sends only the edited fields, with a cleared one as null", () => {
  const before = rowInputs(bookings, {
    id: "b1",
    version: "v1",
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    name: "Mina",
    deposit: 450,
    day: "2027-03-04",
  });
  const { deposit, day } = before;
  if (deposit?.type !== "money" || day?.type !== "date") throw new Error("Not a typed field.");
  const after = {
    ...before,
    deposit: { ...deposit, value: "12.5" },
    day: { ...day, value: "" },
  };
  expect(changesBetween(before, after)).toEqual({ deposit: 1250, day: null });
});
