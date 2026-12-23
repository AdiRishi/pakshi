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

it("holds a file to the question's limits, and stops asking about one it has hidden", () => {
  const waiver: Question = {
    id: "waiver",
    control: "file",
    label: "Signed waiver",
    accept: ["application/pdf", "image/jpeg"],
    maxBytes: 4,
    required: true,
    showWhen: { question: "group", equals: true },
  };
  const form = [...questions, waiver];
  const problem = (file?: File, group = true) =>
    runForm(form, { group }, "en", file && { waiver: file }).errors.waiver;

  expect(problem()).toBe("required");
  expect(problem(new File(["scan"], "Scan.JPG"))).toBeUndefined();
  expect(problem(new File(["scan"], "scan.png"))).toBe("fileType");
  expect(problem(new File([], "scan.pdf"))).toBe("fileEmpty");
  expect(problem(new File(["scans"], "scan.pdf"))).toBe("fileSize");
  expect(problem(new File(["scans"], "scan.pdf"), false)).toBeUndefined();
});
