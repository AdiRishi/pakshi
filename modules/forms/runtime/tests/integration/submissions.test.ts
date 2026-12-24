import type { FormDefinition, Question } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { open, rows, sentEmail, type Site } from "../site.ts";

const form = "group-enquiry";
const definition: FormDefinition = {
  controls: ["text", "integer", "date", "choice", "checkbox"],
  features: ["conditions"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email" },
    { id: "places", control: "integer", label: "Party size", max: 10 },
    { id: "guided", control: "checkbox", label: "With a guide?" },
    {
      id: "date",
      control: "date",
      label: "Preferred date",
      showWhen: { question: "guided", equals: true },
    },
  ],
};
const definitions = { [form]: definition };
const input = {
  revision: 1,
  idempotencyKey: "first-attempt",
  answers: { email: "visitor@example.com", places: 5 },
};

async function askTime(site: Site) {
  const time: Question = { id: "time", label: "When?", control: "text", required: true };
  const draft = await site.staff("draft", { form });
  if (!draft) throw new Error("Missing draft");
  const questions = [...draft.questions, time];
  await site.staff("saveDraft", { form, version: 1, questions });
  await site.staff("publish", { form, version: 2 });
  return questions;
}
const all = async (site: Site) => (await site.staff("inbox", { status: "all" })).items;

it("gives two simultaneous submissions with one key the same receipt and one email", async () => {
  const site = await open({ definitions, notify: "duty" });
  const [first, second] = await Promise.all([site.submit(form, input), site.submit(form, input)]);
  expect(first.status).toBe("accepted");
  expect(second).toEqual(first);
  await site.deliver();
  expect(await all(site)).toMatchObject([{ answers: input.answers, notification: "sent" }]);
  expect(await sentEmail()).toHaveLength(1);
});

it("rolls the submission back when its follow-up cannot be saved", async () => {
  const site = await open({ definitions, notify: "duty" });
  await env.DB.prepare("ALTER TABLE jobs_saved RENAME TO jobs_hidden").run();
  await expect(site.submit(form, input)).rejects.toThrow("jobs_saved");
  expect(await all(site)).toEqual([]);
  await env.DB.prepare("ALTER TABLE jobs_hidden RENAME TO jobs_saved").run();
  expect(await site.submit(form, input)).toMatchObject({ status: "accepted" });
});

it("reveals no receipt to another visitor who knows the key", async () => {
  const site = await open({ definitions });
  await site.accept(form, input);
  expect(await site.submit(form, input, await site.issueGuest())).toEqual({ status: "forbidden" });
  expect(await site.submit(form, input, crypto.randomUUID())).toEqual({ status: "forbidden" });
});

it("answers a retry after publication and keeps the questions the visitor saw", async () => {
  const site = await open({ definitions });
  const receipt = await site.accept(form, input);
  const questions = await askTime(site);
  expect(await site.submit(form, input)).toEqual({ status: "accepted", receipt });
  expect(await site.submit(form, { ...input, answers: {} })).toEqual({ status: "conflict" });
  expect(await site.submit(form, { ...input, idempotencyKey: "new" })).toMatchObject({
    status: "changed",
    form: { revision: 2, questions },
  });
  const saved = await site.staff("open", { receipt });
  expect(saved).toMatchObject({ revision: 1, answers: input.answers });
  expect(saved?.questions.map(({ id }) => id)).toEqual(["email", "places", "guided", "date"]);
});

it("names each wrong, hidden or unknown answer without using up the key", async () => {
  const site = await open({ definitions });
  const answers = { email: "  ", places: 11, guided: false, date: "2027-02-28", extra: "x" };
  expect(await site.submit(form, { ...input, answers })).toEqual({
    status: "invalid",
    errors: { email: "required", places: "max", date: "hidden", extra: "unknown" },
  });
  expect(await site.submit(form, input)).toMatchObject({ status: "accepted" });
});

it("keeps a deleted visitor's retry valid without keeping their answers", async () => {
  const site = await open({ definitions });
  const receipt = await site.accept(form, input);
  expect(await site.staff("delete", { receipt })).toEqual({ deleted: true });
  expect(await site.staff("open", { receipt })).toBeNull();
  const kept = JSON.stringify(await rows("SELECT * FROM forms_tombstones"));
  expect(kept).not.toContain(input.answers.email);
  expect(await site.submit(form, input)).toEqual({ status: "accepted", receipt });
  expect(await all(site)).toEqual([]);
});

it("limits new submissions from one address but never the retry of a saved one", async () => {
  const site = await open({ definitions });
  const from = async (address: string, idempotencyKey: string) =>
    (await site.submit(form, { ...input, idempotencyKey }, site.visitor, address)).status;
  const outcomes = [];
  for (let i = 0; i < 40; i++) outcomes.push(await from("203.0.113.7", String(i)));
  expect(outcomes[0]).toBe("accepted");
  expect(outcomes.at(-1)).toBe("limited");
  expect(await from("203.0.113.7", "0")).toBe("accepted");
  expect(await from("198.51.100.4", "elsewhere")).toBe("accepted");
});
