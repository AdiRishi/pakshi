import type { FormSummary, Question } from "@pakshi/staff";
import { expect, it } from "vitest";

import { changesBetween, sameQuestions } from "../../../src/forms/questions.ts";
import { rewordChoice, toQuestions, toRows } from "../../../src/forms/rows.ts";

const email: Question = { id: "email", control: "email", label: "Contact email", required: true };
const time: Question = {
  id: "timeOfDay",
  control: "choice",
  label: "When would you like to start?",
  options: ["Morning", "Afternoon"],
  translations: {
    fr: {
      label: "Quand voulez-vous partir ?",
      optionLabels: { Morning: "Matin", Afternoon: "Après-midi" },
    },
  },
};
const breakfast: Question = {
  id: "breakfast",
  control: "checkbox",
  label: "Add breakfast",
  help: "Served at the café.",
  step: "Extras",
  showWhen: { question: "timeOfDay", equals: "Morning" },
  translations: { fr: { label: "Ajouter un petit-déjeuner", step: "Options" } },
};
const waiver: Question = {
  id: "waiver",
  control: "file",
  label: "Signed waiver",
  accept: ["application/pdf"],
  maxBytes: 2 * 1024 * 1024,
};
const questions = [email, time, breakfast, waiver];
const form: Omit<FormSummary, "id" | "revision" | "notification" | "webhook"> = {
  controls: ["email", "choice", "checkbox", "file"],
  required: { email: "email" },
  features: ["steps", "conditions"],
  locales: ["en", "fr"],
  questions,
};

it("loses nothing of a stored form when nobody changes anything", () => {
  expect(sameQuestions(toQuestions(toRows(questions, form), form), questions)).toBe(true);
});

it("keeps the value, translation and condition of a live choice when its words change", () => {
  const rows = toRows(questions, form).map((row) =>
    row.kind === "question" && row.id === "timeOfDay"
      ? {
          ...row,
          choices: row.choices.map((choice) =>
            choice.value === "Morning"
              ? rewordChoice(row.choices, choice, "Early morning", "en")
              : choice,
          ),
        }
      : row,
  );
  const [, edited, dependent] = toQuestions(rows, form);
  expect(edited).toMatchObject({
    options: ["Morning", "Afternoon"],
    optionLabels: { Morning: "Early morning" },
    translations: { fr: { optionLabels: { Morning: "Matin" } } },
  });
  expect(dependent?.showWhen).toEqual({ question: "timeOfDay", equals: "Morning" });
});

it("shows a reviewer which questions were added, edited and removed", () => {
  const renamed = { ...waiver, label: "Signed form" };
  expect(changesBetween([email, waiver], [renamed, time])).toMatchObject([
    {
      kind: "edited",
      id: "waiver",
      details: [{ kind: "label", from: "Signed waiver", to: "Signed form" }],
    },
    { kind: "added", id: "timeOfDay" },
    { kind: "removed", id: "email" },
  ]);
});
