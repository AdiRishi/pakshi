import type { Answers, Question } from "@pakshi/staff";
import { expect, it } from "vitest";

import { runForm } from "../../../src/forms/visitor.ts";

const questions: Question[] = [
  { id: "group", control: "checkbox", label: "Coming as a group" },
  {
    id: "transport",
    control: "checkbox",
    label: "Arranging your own transport",
    showWhen: { question: "group", equals: true },
  },
  {
    id: "pickup",
    control: "text",
    label: "Where should we collect you?",
    showWhen: { question: "transport", equals: false },
  },
  {
    id: "name",
    control: "text",
    label: "Your name",
    showWhen: { question: "group", equals: false },
  },
];

const asked = (answers: Answers) =>
  runForm(questions, answers).steps.flatMap((step) => step.questions.map(({ id }) => id));

it("treats a visible box nobody has touched as not ticked", () => {
  expect(asked({})).toEqual(["group", "name"]);
  expect(asked({ group: true })).toEqual(["group", "transport", "pickup"]);
  expect(asked({ group: true, transport: true })).toEqual(["group", "transport"]);
});
