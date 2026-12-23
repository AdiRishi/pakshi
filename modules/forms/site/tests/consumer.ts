import { defineForm, forms, type PublishedForm } from "@pakshi/forms";
import { defineSite, type Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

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
const config = defineSite({
  modules: { enquiries: forms({ definitions: { booking, feedback } }) },
});

export async function submit(binding: RuntimeBinding<typeof config>) {
  const site: Client<typeof config> = createClient(config, binding, {
    guest: await binding.guest(),
  });
  const form: PublishedForm | null = await site.enquiries.get("booking");
  if (!form) return;
  const attempt = { revision: form.revision, idempotencyKey: "group-1" };
  const answers = { places: 5, email: "organiser@example.com", time: "Morning" };
  const result = await site.enquiries.submit("booking", { ...attempt, answers });
  if (result.status === "accepted") return result.receipt.toUpperCase();
  if (result.status === "changed") return result.form.questions;
  // @ts-expect-error Only accepted submissions have a receipt.
  result.receipt.toUpperCase();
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
