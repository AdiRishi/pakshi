import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import { datesFrom, movedBy, startsIn } from "../../../src/records/repeat.ts";

const clock = { timeZone: "Europe/London", locale: "en-GB" };
const fields: Fields = {
  born: { kind: "date" },
  starts: { kind: "datetime" },
  ends: { kind: "datetime" },
  paidUntil: { kind: "datetime" },
};
const lesson = {
  born: "2015-03-22",
  starts: { $date: "2027-03-22T18:00:00.000Z" },
  ends: { $date: "2027-03-22T19:00:00.000Z" },
  paidUntil: { $date: "2027-12-31T12:00:00.000Z" },
};

it("moves a lesson with its end, and neither a birthday nor the last day of the year", () => {
  expect(startsIn(fields, lesson, clock)).toEqual(["born", "starts", "paidUntil"]);
  const dates = datesFrom("starts", fields, lesson, clock);
  expect(dates).toEqual({ day: "2027-03-22", moving: ["starts", "ends"] });
  // The clocks change on 28 March, and the lesson stays at six in the evening.
  expect(movedBy(7, dates, lesson, clock)).toEqual({
    ...lesson,
    starts: { $date: "2027-03-29T17:00:00.000Z" },
    ends: { $date: "2027-03-29T18:00:00.000Z" },
  });
});
