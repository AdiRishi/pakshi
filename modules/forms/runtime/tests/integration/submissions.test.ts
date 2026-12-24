import type { FormDefinition, Question } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { beforeWrite, open, rows, sentEmail, type Site } from "../site.ts";

const form = "group-enquiry";
const definition: FormDefinition = {
  controls: ["text", "integer", "date", "choice"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email", maxLength: 60 },
    { id: "places", control: "integer", label: "Party size", min: 1, max: 10 },
    { id: "date", control: "date", label: "Preferred date" },
  ],
};
const definitions = { [form]: definition };
const twoForms = { definitions: { [form]: definition, waitlist: definition } };
const input = {
  revision: 1,
  idempotencyKey: "first-attempt",
  answers: { email: "visitor@example.com", places: 5 },
};
const time: Question = {
  id: "time",
  label: "When?",
  control: "choice",
  options: ["Morning", "Afternoon"],
  required: true,
};

async function publish(site: Site, change: (questions: readonly Question[]) => Question[]) {
  const draft = await site.staff("draft", { form });
  if (!draft) throw new Error("Missing draft");
  const questions = change(draft.questions);
  const saved = await site.staff("saveDraft", { form, version: draft.version, questions });
  if (saved?.status !== "saved") throw new Error("Draft was not saved");
  const published = await site.staff("publish", { form, version: saved.draft.version });
  if (published?.status !== "published") throw new Error(JSON.stringify(published));
  return published.form;
}
const askTime = (site: Site) => publish(site, (questions) => [...questions, time]);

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

it("saves nothing and emails nobody when staff publish just before the commit", async () => {
  const site = await open({ definitions });
  const visitor = await open(
    { definitions, notify: "duty" },
    { db: beforeWrite("forms_submissions", () => askTime(site)) },
  );
  expect(await visitor.submit(form, input)).toMatchObject({
    status: "changed",
    form: { revision: 2, questions: [...definition.initialQuestions, time] },
  });
  await visitor.deliver();
  expect(await all(site)).toEqual([]);
  expect(await sentEmail()).toEqual([]);
});

it("rolls the submission back when its follow-up cannot be saved", async () => {
  const site = await open({ definitions, notify: "duty" });
  await env.DB.prepare("ALTER TABLE jobs_saved RENAME TO jobs_hidden").run();
  await expect(site.submit(form, input)).rejects.toThrow("jobs_saved");
  expect(await all(site)).toEqual([]);
  await env.DB.prepare("ALTER TABLE jobs_hidden RENAME TO jobs_saved").run();
  expect(await site.submit(form, input)).toMatchObject({ status: "accepted" });
});

it("keeps keys apart by form and reveals no receipt to another visitor", async () => {
  const site = await open(twoForms);
  const stranger = await site.issueGuest();
  const receipt = await site.accept(form, input);
  expect(await site.submit(form, input, stranger)).toEqual({ status: "forbidden" });
  expect(await site.accept("waitlist", input, stranger)).not.toBe(receipt);
  expect(await site.submit(form, input, crypto.randomUUID())).toEqual({ status: "forbidden" });
  expect(await all(site)).toHaveLength(2);
});

it("answers a retry after publication and keeps the questions the visitor saw", async () => {
  const site = await open({ definitions });
  const receipt = await site.accept(form, input);
  const live = await askTime(site);
  const reordered = { ...input, answers: { places: 5, email: "visitor@example.com" } };
  expect(await site.submit(form, reordered)).toEqual({ status: "accepted", receipt });
  expect(await site.submit(form, { ...input, answers: {} })).toEqual({ status: "conflict" });
  expect(await site.submit(form, { ...input, idempotencyKey: "new" })).toEqual({
    status: "changed",
    form: live,
  });
  expect(await site.staff("open", { receipt })).toMatchObject({
    revision: 1,
    questions: definition.initialQuestions,
    answers: input.answers,
    notification: null,
    webhook: null,
  });
});

it("reports each invalid field without using up the key", async () => {
  const site = await open({ definitions });
  const { revision } = await askTime(site);
  const wrong = { email: "  ", places: 11, date: "2025-02-29", time: "Evening", extra: "x" };
  const result = await site.submit(form, { ...input, revision, answers: wrong });
  if (result.status !== "invalid") throw new Error(result.status);
  expect(Object.keys(result.errors).sort()).toEqual(["date", "email", "extra", "places", "time"]);
  const right = { ...input.answers, date: "2028-02-29", time: "Morning" };
  expect(await site.submit(form, { ...input, revision, answers: right })).toMatchObject({
    status: "accepted",
  });
});

it("calls a malformed submission invalid instead of failing the site's request", async () => {
  const site = await open({ definitions });
  // The site passes on whatever a browser sends.
  expect(await site.submitRaw(form, { ...input, answers: { email: { nested: true } } })).toEqual({
    status: "invalid",
    errors: { form: "Invalid submission" },
  });
});

const routes: Question = {
  id: "routes",
  label: "Pick walks",
  control: "multiChoice",
  options: ["bay", "ridge", "park"],
  optionLabels: { ridge: "High ridge" },
  translations: { fr: { step: "Itinéraire", label: "Balades", optionLabels: { ridge: "Crête" } } },
  required: true,
  step: "Itinerary",
  showWhen: { question: "custom", equals: true },
};
const itinerary: FormDefinition = {
  controls: ["checkbox", "multiChoice", "number"],
  locales: ["en", "fr"],
  features: ["conditions", "steps"],
  required: {},
  initialQuestions: [
    { id: "custom", label: "Custom route?", control: "checkbox" },
    { id: "hours", label: "Hours", control: "number", min: 0.5 },
    routes,
  ],
};
const multilingual = { definitions: { [form]: itinerary } };

it("refuses hidden answers, unsupported locales and invalid selections", async () => {
  const site = await open(multilingual);
  const submit = (answers: Record<string, boolean | number | string[]>, locale = "fr") =>
    site.submit(form, { ...input, answers, locale });
  expect(await submit({ custom: false, routes: ["bay"], hours: 0, departed: true })).toEqual({
    status: "invalid",
    errors: { routes: "hidden", hours: "min", departed: "unknown" },
  });
  expect(await submit({ custom: true, routes: ["bay", "bay"] })).toEqual({
    status: "invalid",
    errors: { routes: "multiChoice" },
  });
  expect(await submit({ custom: true })).toEqual({
    status: "invalid",
    errors: { routes: "required" },
  });
  expect(await submit({ custom: false }, "es")).toEqual({
    status: "invalid",
    errors: { locale: "locale" },
  });
  expect(await submit({ custom: false })).toMatchObject({ status: "accepted" });
  expect(await all(site)).toMatchObject([{ answers: { custom: false }, locale: "fr" }]);
});

it("compares selections as a set and keeps the first submission's order", async () => {
  const site = await open(multilingual);
  const answers = { custom: true, hours: 1.5, routes: ["ridge", "bay"] };
  const request = { ...input, answers, locale: "fr" };
  const receipt = await site.accept(form, request);
  await publish(site, (questions) => questions.filter(({ id }) => id !== "routes"));
  const reordered = { ...request, answers: { ...answers, routes: ["bay", "ridge"] } };
  expect(await site.submit(form, reordered)).toEqual({ status: "accepted", receipt });
  const fewer = { ...request, answers: { ...answers, routes: ["bay"] } };
  expect(await site.submit(form, fewer)).toEqual({ status: "conflict" });
  expect(await site.staff("open", { receipt })).toMatchObject({
    revision: 1,
    locale: "fr",
    answers,
    questions: itinerary.initialQuestions,
  });
});

it("keeps a deleted visitor's retry valid without keeping their answers", async () => {
  const site = await open(multilingual);
  const stranger = await site.issueGuest();
  const request = { ...input, answers: { custom: true, routes: ["bay", "ridge"] } };
  const receipt = await site.accept(form, request);
  expect(await site.staff("delete", { receipt })).toEqual({ deleted: true });
  expect(await site.staff("delete", { receipt })).toEqual({ deleted: false });
  expect(await site.staff("mark", { receipt, read: false })).toEqual({ marked: false });
  expect(await site.staff("open", { receipt })).toBeNull();
  expect(await all(site)).toEqual([]);
  const kept = JSON.stringify(await rows("SELECT * FROM forms_tombstones"));
  expect(kept).not.toContain("ridge");
  expect(kept).not.toContain(input.idempotencyKey);

  await publish(site, (questions) => [...questions]);
  const retry = { ...request, answers: { routes: ["ridge", "bay"], custom: true } };
  expect(await site.submit(form, retry)).toEqual({ status: "accepted", receipt });
  expect(await site.submit(form, retry, stranger)).toEqual({ status: "forbidden" });
  expect(await site.submit(form, input)).toEqual({ status: "conflict" });
  expect(await all(site)).toEqual([]);
});

it("cannot save a second submission under a key that is saved and deleted meanwhile", async () => {
  const other = await open({ definitions });
  let receipt = "";
  const site = await open(
    { definitions, notify: "duty" },
    {
      db: beforeWrite("forms_submissions", async () => {
        receipt = await other.accept(form, input, site.visitor);
        await other.staff("delete", { receipt });
      }),
    },
  );
  expect(await site.submit(form, input)).toEqual({ status: "accepted", receipt });
  await site.deliver();
  expect(await all(site)).toEqual([]);
  expect(await sentEmail()).toEqual([]);
});

it("limits new submissions from one address but never the retry of a saved one", async () => {
  const site = await open({ definitions });
  const from = (address: string, idempotencyKey: string) =>
    site.submit(form, { ...input, idempotencyKey }, site.visitor, address);
  const outcomes = [];
  for (let i = 0; i < 40; i++) outcomes.push((await from("203.0.113.7", String(i))).status);
  expect(outcomes[0]).toBe("accepted");
  expect(outcomes.at(-1)).toBe("limited");
  expect(await from("203.0.113.7", "0")).toMatchObject({ status: "accepted" });
  expect(await from("198.51.100.4", "elsewhere")).toMatchObject({ status: "accepted" });
});
