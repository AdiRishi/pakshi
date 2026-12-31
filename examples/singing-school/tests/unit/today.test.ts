import { expect, it } from "vitest";

import { classesIn, classToOpen } from "../../src/studio/classes";

const at = (time: string) => new Date(`2026-12-01T${time}+05:30`);
const meeting = (time: string, calledOff = false) => ({
  starts: at(time),
  minutes: 60,
  calledOff,
});
const day = [meeting("10:00"), meeting("17:00", true), meeting("18:30")];

it.for([
  ["the first class before the day begins", "08:00", "10:00"],
  ["a class until its last minute", "10:59", "10:00"],
  ["the next class that meets, past one that is called off", "11:00", "18:30"],
  ["the last class when all are over", "22:00", "18:30"],
] as const)("opens the register on %s", ([, now, starts]) => {
  expect(classToOpen(day, at(now).getTime())?.starts).toEqual(at(starts));
});

it("keeps the original and revised times of one class separately selectable", () => {
  const choir = {
    class: "choir",
    title: "Choir",
    minutes: 60,
    places: 8,
    calledOff: false,
    present: false,
  };
  const classes = classesIn({
    titles: [],
    isCut: false,
    rows: [
      { ...choir, starts: { $date: "2026-12-01T14:00:00.000Z" } },
      { ...choir, starts: { $date: "2026-12-01T13:00:00.000Z" }, student: "Lina", booking: "lina" },
    ],
  });
  expect(classes).toMatchObject([
    { starts: at("18:30"), students: [{ student: "Lina" }] },
    { starts: at("19:30"), students: [] },
  ]);
  expect(classes[0]?.id).not.toBe(classes[1]?.id);
});

it("refuses to offer an attendance change when an older register omits the current mark", () => {
  const rows = [
    {
      class: "choir",
      title: "Choir",
      minutes: 60,
      places: 8,
      calledOff: false,
      starts: { $date: "2026-12-01T13:00:00.000Z" },
      student: "Lina",
      booking: "lina",
    },
  ];
  expect(() => classesIn({ rows, titles: [], isCut: false })).toThrow(/incomplete/);
});
