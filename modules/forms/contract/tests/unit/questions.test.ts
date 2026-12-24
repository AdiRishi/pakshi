import { validateQuestions } from "@repo/forms-contract/projection";
import type { Question } from "@repo/forms-contract/site";
import { expect, it } from "vitest";

it("refuses a condition that cannot hold or that hides an answer site code needs", () => {
  const site = { controls: ["choice", "text"], required: {}, features: ["conditions"] } as const;
  const start = {
    id: "start",
    label: "Start",
    control: "choice",
    options: ["am", "pm"],
  } satisfies Question;
  const pickup = {
    id: "pickup",
    label: "Pickup point",
    control: "text",
    showWhen: { question: "start", equals: "am" },
    required: true,
  } satisfies Question;
  const problems = (questions: Question[], required = {}) => [
    ...validateQuestions({ ...site, required }, questions).keys(),
  ];
  expect(problems([start, pickup])).toEqual([]);
  expect(problems([pickup, start])).toEqual(["pickup"]);
  expect(problems([{ ...start, options: ["pm"] }, pickup])).toEqual(["pickup"]);
  expect(problems([start, pickup], { pickup: "text" })).toEqual(["pickup"]);
});
