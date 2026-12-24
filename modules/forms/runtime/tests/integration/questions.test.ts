import type { FormDefinition } from "@repo/forms-contract";
import { expect, it } from "vitest";

import { open } from "../site.ts";

const form = "group-enquiry";
const definition: FormDefinition = {
  controls: ["text", "integer", "date"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email" },
    { id: "places", control: "integer", label: "Party size" },
    { id: "date", control: "date", label: "Preferred date" },
  ],
};
const definitions = { [form]: definition };
const initial = definition.initialQuestions.map((question) =>
  question.id === "date" ? question : { ...question, required: true },
);

it("keeps the live questions while staff correct a draft the site cannot use", async () => {
  const { staff, get } = await open({ definitions });
  const incomplete = initial.filter(({ id }) => id !== "places");
  await staff("saveDraft", { form, version: 1, questions: incomplete });
  expect(await staff("publish", { form, version: 2 })).toMatchObject({
    status: "invalid",
    errors: { places: expect.any(String) },
  });
  expect(await staff("draft", { form })).toEqual({ version: 2, questions: incomplete });
  expect(await get(form)).toEqual({ revision: 1, questions: initial });
  const stale = { form, version: 1 };
  expect(await staff("saveDraft", { ...stale, questions: initial })).toEqual({
    status: "conflict",
  });
  expect(await staff("publish", stale)).toEqual({ status: "conflict" });
});

it("keeps the questions staff published when a new release brings its own", async () => {
  const { staff } = await open({ definitions });
  const questions = initial.map((question) => ({ ...question, label: "Reworded" }));
  await staff("saveDraft", { form, version: 1, questions });
  await staff("publish", { form, version: 2 });
  const next = await open({ definitions });
  expect(await next.get(form)).toEqual({ revision: 2, questions });
});

it("stops a release that cannot show a question of the live form", async () => {
  await open({ definitions });
  const smaller: FormDefinition = {
    ...definition,
    controls: ["text", "integer"],
    initialQuestions: definition.initialQuestions.slice(0, 2),
  };
  await expect(open({ definitions: { [form]: smaller } })).rejects.toThrow(
    "forms.group-enquiry.date: The site does not support date questions.\nThe live site already shows",
  );
});
