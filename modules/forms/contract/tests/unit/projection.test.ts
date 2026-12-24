import { projectForm } from "@repo/forms-contract/projection";
import type { Question } from "@repo/forms-contract/site";
import { expect, it } from "vitest";

const transport = {
  id: "transport",
  label: "Need a lift?",
  control: "checkbox",
} satisfies Question;
const route = {
  id: "route",
  label: "Route",
  help: "Choose a pickup",
  control: "choice",
  options: ["east", "west"],
  step: "Getting there",
  showWhen: { question: "transport", equals: true },
  translations: { fr: { label: "Trajet", step: "Accès", optionLabels: { east: "Est" } } },
} satisfies Question;
const address = {
  id: "address",
  label: "Street address",
  control: "text",
  showWhen: { question: "route", equals: "east" },
  required: true,
} satisfies Question;

it("asks only the questions that the answers lead to, in the visitor's language", () => {
  const questions = [transport, route, address];
  const shown = projectForm(questions, { transport: true, route: "east" }, "fr");
  expect(shown.steps[1]).toMatchObject({
    title: "Accès",
    questions: [
      {
        label: "Trajet",
        help: "Choose a pickup",
        optionLabels: { east: "Est", west: "west" },
      },
      { label: "Street address" },
    ],
  });
  expect(shown.answers).toEqual({ transport: true, route: "east" });
  expect(shown.errors).toEqual({ address: "required" });

  const stale = { transport: false, route: "east", address: "Old address" };
  expect(projectForm(questions, stale)).toEqual({
    steps: [{ questions: [transport] }],
    answers: { transport: false },
    errors: {},
  });
});

it("keeps wrong answers for correction and says what is wrong with each", () => {
  const questions: Question[] = [
    { id: "contact", label: "Email", control: "email" },
    { id: "website", label: "Website", control: "url" },
    { id: "date", label: "Date", control: "date" },
    { id: "distance", label: "Distance", control: "number", max: 9.5 },
    { id: "consent", label: "Consent", control: "checkbox", required: true },
  ];
  const answers = {
    contact: "invalid@",
    website: "javascript:void(0)",
    date: "2026-02-29",
    distance: 10,
    consent: false,
  };
  const result = projectForm(questions, answers);
  expect(result.answers).toEqual(answers);
  expect(result.errors).toEqual({
    contact: "email",
    website: "url",
    date: "date",
    distance: "max",
    consent: "required",
  });
});
