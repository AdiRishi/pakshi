import { expect, it } from "vitest";

import { classToOpen } from "../src/studio/classes";
import { inChennai } from "./school";

const at = (time: string) => inChennai("2026-12-01", time);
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
