import {
  defineForm,
  forms,
  localizeQuestion,
  projectForm,
  validateQuestions,
  type Answers,
  type PublishedForm,
} from "@pakshi/forms";
import { defineSite, type Client } from "pakshi";
import { createClient, issueGuest, type RuntimeBinding } from "pakshi/server";

const booking = defineForm({
  controls: ["integer", "text", "choice"],
  required: { places: "integer", email: "text" },
  initialQuestions: [
    { id: "places", control: "integer", label: "Places", min: 1 },
    { id: "email", control: "text", label: "Contact email" },
  ],
});
const feedback = defineForm({
  controls: ["text"],
  required: { message: "text" },
  initialQuestions: [{ id: "message", control: "text", label: "Comments" }],
});
const preferences = defineForm({
  controls: ["checkbox", "number", "multiChoice", "textarea"],
  features: ["steps", "conditions"],
  locales: ["en", "fr"],
  required: { consent: "checkbox", distance: "number", days: "multiChoice" },
  initialQuestions: [
    { id: "consent", control: "checkbox", label: "I accept the terms" },
    { id: "distance", control: "number", label: "Distance", min: 0.5 },
    {
      id: "days",
      control: "multiChoice",
      label: "Days",
      step: "Availability",
      options: ["sat", "sun"],
      optionLabels: { sat: "Saturday", sun: "Sunday" },
      translations: { fr: { label: "Jours", optionLabels: { sat: "Samedi", sun: "Dimanche" } } },
    },
    {
      id: "notes",
      control: "textarea",
      label: "Notes",
      showWhen: { question: "consent", equals: true },
    },
  ],
});
const waiver = defineForm({
  controls: ["file"],
  required: { signed: "file" },
  initialQuestions: [
    {
      id: "signed",
      control: "file",
      label: "Signed waiver",
      accept: ["application/pdf"],
      maxBytes: 100_000,
    },
  ],
});
const config = defineSite({
  modules: { enquiries: forms({ definitions: { booking, feedback, preferences, waiver } }) },
});

export async function submit(binding: RuntimeBinding) {
  const site: Client<typeof config> = createClient(
    config,
    { PAKSHI: binding },
    {
      guest: await issueGuest(binding),
    },
  );
  const form: PublishedForm | null = await site.enquiries.get("booking");
  if (!form) return;
  const attempt = { revision: form.revision, idempotencyKey: "group-1" };
  const answers = { places: 5, email: "organiser@example.com", time: "Morning" };
  const visible = projectForm(form.questions, answers);
  const { email, places } = visible.answers;
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- The browser example narrows already validated answers without a schema dependency.
  if (typeof email !== "string" || typeof places !== "number") return;
  const result = await site.enquiries.submit("booking", {
    ...attempt,
    answers: { ...visible.answers, email, places },
  });
  if (result.status === "accepted") return result.receipt.toUpperCase();
  if (result.status === "changed") return result.form.questions;
  // @ts-expect-error Only accepted submissions have a receipt.
  result.receipt.toUpperCase();
}

export async function submitPreferences(site: Client<typeof config>) {
  const attempt = { revision: 1, idempotencyKey: "group-3", locale: "fr" };
  const answers = { consent: true, distance: 4.5, days: ["sat", "sun"] } as const;
  await site.enquiries.submit("preferences", { ...attempt, answers });
  const wrongConsent = { ...answers, consent: "on" };
  const wrongDistance = { ...answers, distance: "4.5" };
  const wrongDays = { ...answers, days: "sat" };
  // @ts-expect-error A checkbox needs a boolean.
  await site.enquiries.submit("preferences", { ...attempt, answers: wrongConsent });
  // @ts-expect-error Distances must be numeric.
  await site.enquiries.submit("preferences", { ...attempt, answers: wrongDistance });
  // @ts-expect-error Multiple selections are arrays even when there is just one answer.
  await site.enquiries.submit("preferences", { ...attempt, answers: wrongDays });
}

export function renderPreferences(form: PublishedForm, answers: Answers) {
  const errors = validateQuestions(preferences, form.questions);
  const locale = form.locales?.[0];
  const preview = projectForm(form.questions, answers, locale);
  const first = form.questions[0];
  if (!first) return;
  const question = localizeQuestion(first, locale);
  // @ts-expect-error The visitor cannot edit published choices.
  if (question.control === "multiChoice") question.options.push("mon");
  // @ts-expect-error Projected answers are read-only for visitors.
  preview.answers.days = ["sat"];
  return { error: errors.get(question.id), steps: preview.steps };
}

export async function rejectInvalidCalls(site: Client<typeof config>) {
  const attempt = { revision: 1, idempotencyKey: "group-2" };
  await site.enquiries.submit("feedback", { ...attempt, answers: { message: "Hello" } });
  // @ts-expect-error Module names come from the site configuration.
  await site.forms.get("booking");
  // @ts-expect-error The staff inbox is private.
  await site.enquiries.list();
  // @ts-expect-error The form was renamed.
  await site.enquiries.get("reservation");
  // @ts-expect-error Required answers depend on the selected form.
  await site.enquiries.submit("booking", { ...attempt, answers: { message: "Hello" } });
  // @ts-expect-error A booking requires the contact email.
  await site.enquiries.submit("booking", { ...attempt, answers: { places: 5 } });
  // @ts-expect-error A booking requires the number of places.
  await site.enquiries.submit("booking", { ...attempt, answers: { email: "a@b.c" } });
  // @ts-expect-error The number of places must be numeric.
  await site.enquiries.submit("booking", { ...attempt, answers: { places: "5", email: "a@b.c" } });
  // @ts-expect-error A feedback message must be text.
  await site.enquiries.submit("feedback", { ...attempt, answers: { message: 5 } });
}

defineForm({
  controls: ["text"],
  // @ts-expect-error This form cannot render an integer control.
  required: { places: "integer" },
  initialQuestions: [],
});

defineForm({
  controls: ["text"],
  required: {},
  // @ts-expect-error The site must support the control used by each initial question.
  initialQuestions: [{ id: "call", control: "phone", label: "Phone" }],
});

export async function submitWaiver(site: Client<typeof config>, request: Request) {
  const upload = await site.enquiries.upload(
    "waiver",
    {
      revision: 1,
      question: "signed",
      type: "application/pdf",
      size: 1234,
      filename: "signed.pdf",
    },
    request,
  );
  if (upload.status !== "uploaded") return;
  const attempt = { revision: 1, idempotencyKey: "signed-1" };
  await site.enquiries.submit("waiver", { ...attempt, answers: { signed: upload.id } });
  // @ts-expect-error Each question accepts one upload ID.
  await site.enquiries.submit("waiver", { ...attempt, answers: { signed: [upload.id] } });
  // @ts-expect-error Only staff can download attachments.
  await site.enquiries.download("receipt", "signed");
}
