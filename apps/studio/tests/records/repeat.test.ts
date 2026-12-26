import { expect, it } from "vitest";

import { datesOf, movedBy } from "../../src/records/repeat.ts";

const clock = { timeZone: "Europe/London", locale: "en-GB" };

it("moves a lesson with its end, and neither the pupil's birthday nor the last day of the year", () => {
  const values = {
    pupil: "Ida",
    starts: { $date: "2027-03-22T18:00:00.000Z" },
    ends: { $date: "2027-03-22T19:00:00.000Z" },
    born: "2015-03-22",
    paidUntil: { $date: "2027-12-31T12:00:00.000Z" },
  };
  const dates = datesOf(
    {
      pupil: { kind: "text" },
      starts: { kind: "datetime" },
      ends: { kind: "datetime" },
      born: { kind: "date" },
      paidUntil: { kind: "datetime" },
    },
    values,
    clock,
  );
  expect(dates).toEqual({
    day: "2027-03-22",
    moving: ["starts", "ends"],
    staying: ["born", "paidUntil"],
  });
  // The clocks change on 28 March, and the lesson stays at six in the evening.
  expect(dates && movedBy(7, dates, values, clock)).toEqual({
    ...values,
    starts: { $date: "2027-03-29T17:00:00.000Z" },
    ends: { $date: "2027-03-29T18:00:00.000Z" },
  });
});
