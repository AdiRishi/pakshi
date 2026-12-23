import { validateQuestions } from "@repo/forms-contract/projection";
import type { Question } from "@repo/forms-contract/site";
import { expect, it } from "vitest";

const site = {
  controls: ["choice", "checkbox", "text", "multiChoice"],
  required: {},
  locales: ["en", "fr"],
  features: ["conditions", "steps"],
} as const;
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

it("requires an earlier question with a matching condition value", () => {
  expect(validateQuestions(site, [start, pickup]).size).toBe(0);
  expect(validateQuestions(site, [pickup, start]).has("pickup")).toBe(true);
  expect(validateQuestions(site, [pickup]).has("pickup")).toBe(true);
  expect(validateQuestions(site, [{ ...start, options: ["pm"] }, pickup]).has("pickup")).toBe(true);
  expect(
    validateQuestions(site, [{ id: "start", label: "AM?", control: "checkbox" }, pickup]).has(
      "pickup",
    ),
  ).toBe(true);
});

it("prevents hiding a question that site code needs on every submission", () => {
  const definition = { ...site, required: { pickup: "text" } } as const;
  expect(validateQuestions(definition, [start, pickup]).has("pickup")).toBe(true);
});

it("rejects controls, steps, conditions and translations the site cannot display", () => {
  const problems = validateQuestions({ ...site, features: [] }, [
    { ...start, step: "Time" },
    pickup,
    { id: "contact", label: "Contact", control: "email" },
    { id: "notes", label: "Notes", control: "text", translations: { es: { label: "Notas" } } },
  ]);
  expect([...problems.keys()]).toEqual(["start", "pickup", "contact", "notes"]);
});

it("rejects repeated option values and translated labels for removed values", () => {
  const problems = validateQuestions(site, [
    { ...start, control: "multiChoice", options: ["am", "am"] },
    { ...start, id: "end", translations: { fr: { optionLabels: { evening: "Soir" } } } },
  ]);
  expect([...problems.keys()]).toEqual(["start", "end"]);
});

it("requires a default locale and rejects ambiguous or malformed locale tags", () => {
  expect(validateQuestions(site, [start]).size).toBe(0);
  for (const locales of [[], ["en", "EN"], ["fr-FR", "fr-fr"], ["not_a_tag"]]) {
    expect(validateQuestions({ ...site, locales }, [start]).size).toBe(1);
  }
});

it("requires an explicit file allowlist and a positive byte limit up to 8 MiB", () => {
  const site = { controls: ["file"], required: {} } as const;
  const question = {
    id: "waiver",
    label: "Signed waiver",
    control: "file",
    accept: ["application/pdf", "image/jpeg"],
    maxBytes: 8_388_608,
  } satisfies Question;
  expect(validateQuestions(site, [question]).size).toBe(0);
  for (const maxBytes of [0, 0.5, 8_388_609]) {
    expect(validateQuestions(site, [{ ...question, maxBytes }]).has("waiver")).toBe(true);
  }
  expect(validateQuestions(site, [{ ...question, accept: [] }]).has("waiver")).toBe(true);
  expect(
    validateQuestions(site, [{ ...question, accept: ["image/png", "image/png"] }]).has("waiver"),
  ).toBe(true);
});
