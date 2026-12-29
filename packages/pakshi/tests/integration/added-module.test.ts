import { WireDate } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import { defineSite, refused } from "pakshi";
import { addedModuleFrom } from "pakshi/extension";
import { expect, expectTypeOf, it } from "vitest";

import { openSite } from "../support/site-worker.ts";

const bookings = contract("school-bookings", {
  operations: {
    book: operation({
      says: "Book a class and return its end time.",
      input: { starts: WireDate },
      output: WireDate,
      who: { visitor: true },
    }),
  },
});
const school = defineSite({
  name: "Ceramics school",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {},
  modules: {
    classes: addedModuleFrom<typeof bookings>({
      id: bookings.id,
      package: "@school/bookings",
      options: {},
    }),
  },
});
const starts = { $date: "2027-02-01T09:00:00Z" };

it("books a class for the visitor and returns the end time as a date", async () => {
  const { visit, calls } = openSite(school, { answer: () => ({ $date: "2027-02-01T10:00:00Z" }) });
  const { result } = await visit(() => school.modules.classes.book({ starts }));

  expect(calls).toMatchObject([
    { call: "school-bookings.book", actor: "visitor", input: { starts } },
  ]);
  expectTypeOf(result).toEqualTypeOf<Date>();
  expect(result).toEqual(new Date("2027-02-01T10:00:00Z"));
});

it("lets the business handle a full class as a refusal", async () => {
  const { visit, calls } = openSite(school, {
    answer: () => ({ refused: { _tag: "Refusal", code: "full", message: "Class full." } }),
  });
  await expect(visit(() => school.system.modules.classes.book({ starts }))).rejects.toSatisfy(
    (error) => refused(error, "full"),
  );
  expect(calls).toMatchObject([{ actor: "business" }]);
});
