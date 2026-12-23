import { localizeQuestion, projectForm } from "@repo/forms-contract/projection";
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
  options: ["east", "west", "CBD"],
  optionLabels: { east: "East", west: "West" },
  step: "Getting there",
  showWhen: { question: "transport", equals: true },
  translations: { fr: { label: "Trajet", step: "Accès", optionLabels: { east: "Est" } } },
  required: true,
} satisfies Question;
const address = {
  id: "address",
  label: "Street address",
  control: "text",
  showWhen: { question: "route", equals: "east" },
  required: true,
} satisfies Question;

it("hides whole branches even if the caller supplies old answers to their parents", () => {
  const result = projectForm([transport, route, address], {
    transport: false,
    route: "east",
    address: "Old address",
    removed: "No longer asked",
  });
  expect(result).toEqual({
    steps: [{ questions: [transport] }],
    answers: { transport: false },
    errors: {},
  });
});

it("keeps the translated step heading when only the first question is hidden", () => {
  const seats = { id: "seats", control: "integer", label: "Seats" } satisfies Question;
  const result = projectForm([transport, route, seats], {}, "fr");
  expect(result.steps).toEqual([
    { questions: [transport] },
    { title: "Accès", questions: [seats] },
  ]);
});

it("falls back per label without changing the revision or localized choice values", () => {
  const result = projectForm([transport, route, address], { transport: true, route: "east" }, "fr");
  expect(result.steps[1]?.questions[0]).toMatchObject({
    label: "Trajet",
    help: "Choose a pickup",
    optionLabels: { east: "Est", west: "West", CBD: "CBD" },
  });
  expect(result.answers).toEqual({ transport: true, route: "east" });
  expect(result.errors).toEqual({ address: "required" });
  expect(localizeQuestion(route, "en")).toMatchObject({
    label: "Route",
    optionLabels: { east: "East", west: "West", CBD: "CBD" },
  });
});

it("distinguishes an unanswered checkbox from false", () => {
  const reason = {
    id: "reason",
    control: "textarea",
    label: "Why?",
    required: true,
    showWhen: { question: "transport", equals: false },
  } satisfies Question;
  expect(projectForm([transport, reason], {}).errors).toEqual({});
  expect(projectForm([transport, reason], { transport: false }).errors).toEqual({
    reason: "required",
  });
});

it("keeps invalid visible values for correction and reports field codes", () => {
  const questions: Question[] = [
    { id: "contact", label: "Email", control: "email" },
    { id: "phone", label: "Phone", control: "phone" },
    { id: "website", label: "Website", control: "url" },
    { id: "date", label: "Date", control: "date" },
    { id: "size", label: "Size", control: "integer" },
    { id: "distance", label: "Distance", control: "number", max: 9.5 },
    { id: "notes", label: "Notes", control: "textarea", maxLength: 4 },
    { id: "consent", label: "Consent", control: "checkbox", required: true },
    { id: "days", label: "Days", control: "multiChoice", options: ["Sat", "Sun"], required: true },
  ];
  const answers = {
    contact: "invalid@",
    phone: "???",
    website: "javascript:void(0)",
    date: "2026-02-29",
    size: 2.5,
    distance: 10,
    notes: "Too long",
    consent: false,
    days: ["Sat", "Sat"],
  };
  const result = projectForm(questions, answers);
  expect(result.answers).toEqual(answers);
  expect(result.errors).toEqual({
    contact: "email",
    phone: "phone",
    website: "url",
    date: "date",
    size: "integer",
    distance: "max",
    notes: "maxLength",
    consent: "required",
    days: "multiChoice",
  });
  expect(projectForm(questions, { days: [], consent: true }).errors).toEqual({ days: "required" });
  expect(
    projectForm(questions, {
      contact: "member+walks@example.org",
      phone: "+61 (2) 5550 1234",
      website: "https://example.org/walks",
      date: "2028-02-29",
      size: 2,
      distance: 9.5,
      notes: "None",
      consent: true,
      days: ["Sun", "Sat"],
    }).errors,
  ).toEqual({});
});

it("treats property names as question IDs and option values", () => {
  const question = {
    id: "constructor",
    control: "choice",
    label: "Property",
    options: ["constructor", "__proto__"],
    required: true,
  } satisfies Question;
  const result = projectForm([question], {});
  expect(result.answers).toEqual({});
  expect(result.errors).toEqual({ constructor: "required" });
  expect(result.steps[0]?.questions[0]).toMatchObject({
    optionLabels: { constructor: "constructor", ["__proto__"]: "__proto__" },
  });
  expect(projectForm([question], { constructor: "__proto__" }).answers).toEqual({
    constructor: "__proto__",
  });
});

it.each(["lou@example.com;", "lou@example.com/", "lou@-example.com", "lou@localhost"])(
  "rejects an unusable reply address %s",
  (contact) => {
    expect(
      projectForm([{ id: "contact", label: "Reply to", control: "email" }], { contact }).errors,
    ).toEqual({ contact: "email" });
  },
);
