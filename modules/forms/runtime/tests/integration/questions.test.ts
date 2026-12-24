import type { FormDefinition, Question } from "@repo/forms-contract";
import { expect, it } from "vitest";

import { open, type Site } from "../site.ts";

const form = "group-enquiry";
const definition: FormDefinition = {
  controls: ["text", "integer", "date", "choice"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email" },
    { id: "places", control: "integer", label: "Party size" },
    { id: "date", control: "date", label: "Preferred date" },
  ],
};
const definitions = { [form]: definition };
const time: Question = {
  id: "time",
  label: "When?",
  control: "choice",
  options: ["Morning", "Afternoon"],
  step: "Your day",
};
const initial = definition.initialQuestions.map((question) =>
  question.id === "date" ? question : { ...question, required: true },
);

it("keeps the live questions while staff correct a draft the site cannot use", async () => {
  const { staff, get } = await open({ definitions });
  const incomplete = initial.filter(({ id }) => id !== "places");
  expect(await staff("saveDraft", { form, version: 1, questions: incomplete })).toMatchObject({
    status: "saved",
    draft: { version: 2 },
  });
  expect(await staff("publish", { form, version: 2 })).toEqual({
    status: "invalid",
    errors: { places: "The site requires a integer answer on every submission." },
  });
  expect(await staff("draft", { form })).toEqual({ version: 2, questions: incomplete });
  expect(await get(form)).toEqual({ revision: 1, questions: initial });
  const stale = { form, version: 1 };
  expect(await staff("saveDraft", { ...stale, questions: initial })).toEqual({
    status: "conflict",
  });
  expect(await staff("publish", stale)).toEqual({ status: "conflict" });
});

it("lets only one of two publishers of the same draft create a revision", async () => {
  const { staff, get } = await open({ definitions });
  const publish = () => staff("publish", { form, version: 1 });
  const results = await Promise.all([publish(), publish()]);
  const live = { revision: 2, questions: initial };
  expect(results).toContainEqual({ status: "conflict" });
  expect(results).toContainEqual({ status: "published", form: live });
  expect(await get(form)).toEqual(live);
});

it("lists the release's own forms with their published questions, not their drafts", async () => {
  await open({ definitions: { retired: definition } });
  const { staff } = await open({ definitions, notify: "duty", webhook: "crm" });
  await staff("saveDraft", { form, version: 1, questions: [...initial].reverse() });
  expect(await staff("list", null)).toEqual([
    {
      id: form,
      revision: 1,
      questions: initial,
      controls: definition.controls,
      required: definition.required,
      notification: "duty",
      webhook: "crm",
    },
  ]);
  expect(await staff("draft", { form: "retired" })).toBeNull();
});

it("stops a release that cannot show a question, and says who can fix it", async () => {
  const controls = ["text", "integer"] as const;
  const without = { ...definition, controls };
  const reason = "forms.group-enquiry.date: The site does not support date questions.";
  const refusal = async (changed: FormDefinition) =>
    open({ definitions: { [form]: changed } }).then(
      () => "accepted",
      (error: Error) => error.message,
    );
  expect(await refusal(without)).toBe(reason);

  await open({ definitions });
  expect(
    await refusal({ ...without, initialQuestions: definition.initialQuestions.slice(0, 2) }),
  ).toBe(
    `${reason}\nThe live site already shows the group-enquiry form with these questions. Change them in Studio and publish the form, then deploy or roll back again. If Studio refuses the change, first deploy a release that declares both the old and the new controls and does not require the question. Publish the form, then deploy this release.`,
  );
  expect(await refusal({ ...definition, locales: ["en", "en"] })).toBe(
    "forms.group-enquiry.locales: Provide distinct, valid form locales.",
  );
});

it("lets a required question change its control through a release that accepts both", async () => {
  const ask = (control: "text" | "email") => [
    { id: "contact", label: "Contact", control, required: true } as const,
  ];
  const requires = (control: "text" | "email"): FormDefinition => ({
    controls: [control],
    required: { contact: control },
    initialQuestions: ask(control),
  });
  async function publishEmail({ staff }: Site) {
    const draft = await staff("draft", { form });
    if (!draft) throw new Error("Missing draft");
    await staff("saveDraft", { form, version: draft.version, questions: ask("email") });
    return staff("publish", { form, version: draft.version + 1 });
  }
  const before = await open({ definitions: { [form]: requires("text") } });
  const next = { definitions: { [form]: requires("email") } };
  await expect(open(next)).rejects.toThrow("If Studio refuses the change");
  expect(await publishEmail(before)).toMatchObject({ status: "invalid" });

  const both: FormDefinition = { ...requires("text"), controls: ["text", "email"], required: {} };
  const between = await open({ definitions: { [form]: both } });
  expect(await publishEmail(between)).toMatchObject({ status: "published" });
  const after = await open(next);
  expect(await after.get(form)).toMatchObject({ questions: ask("email") });
});

it("publishes a new feature only once a release supports it, then keeps staff's questions", async () => {
  const { staff } = await open({ definitions });
  const questions = [...initial, time];
  await staff("saveDraft", { form, version: 1, questions });
  expect(await staff("publish", { form, version: 2 })).toMatchObject({ status: "invalid" });
  const next = await open({ definitions: { [form]: { ...definition, features: ["steps"] } } });
  expect(await next.staff("publish", { form, version: 2 })).toMatchObject({
    status: "published",
  });
  expect(await next.get(form)).toEqual({ revision: 2, questions, features: ["steps"] });
});

it.each([
  { problem: "a misspelt setting", options: { definitions, notifiy: "duty" }, message: "notifiy" },
  {
    problem: "a form no address can name",
    options: { definitions: { "..": definition } },
    message: "forms settings",
  },
  {
    problem: "two questions with one ID",
    options: {
      definitions: { trip: { ...definition, initialQuestions: [...initial, ...initial] } },
    },
    message: "Question IDs must be unique",
  },
  { problem: "no form", options: { definitions: {} }, message: "definitions" },
])("refuses $problem instead of ignoring it", async ({ options, message }) => {
  await expect(open(options)).rejects.toThrow(message);
});
