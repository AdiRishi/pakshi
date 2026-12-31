import { defineSite, field, form } from "pakshi";

const school = {
  name: "Ceramics school",
  timeZone: "Australia/Sydney",
  languages: ["en", "fr"],
  data: {},
} as const;

const from = "hello@school.example";
const en = {
  subject: "Booked",
  heading: "Your reservation",
  opening: "Hi {student}",
  facts: { seats: "Seats" },
} as const;
const confirmation = {
  title: "Booking",
  when: "A place is confirmed.",
  revision: 1,
  example: { student: "Ana", seats: 1 },
  editable: ["subject"],
  defaults: { en },
} as const;
const site = defineSite({ ...school, email: { from, messages: { confirmation } } });
const { email } = site.system;
const to = "student@home.example";
const values = { student: "Sam", seats: 3 };
const request = { message: "confirmation", to, once: "booking-91", values } as const;

await email.send(request);
await email.send({ ...request, language: "fr", to: { staff: "people.read" } });
// @ts-expect-error An undeclared message has no template.
await email.send({ ...request, message: "receipt" });
// @ts-expect-error A retry needs a stable key.
await email.send({ message: "confirmation", to, values });
// @ts-expect-error Every fact needs a value.
await email.send({ ...request, values: { student: "Sam" } });
// @ts-expect-error The example declares seats as a number.
await email.send({ ...request, values: { student: "Sam", seats: "three" } });
// @ts-expect-error The site has no German language.
await email.send({ ...request, language: "de" });
// @ts-expect-error A one-off body would bypass the protected facts.
await email.send({ ...request, subject: "Booked", text: "One seat" });

defineSite({
  ...school,
  email: {
    from,
    messages: {
      confirmation: {
        ...confirmation,
        // @ts-expect-error A translation can only use declared inputs.
        defaults: { en, fr: { ...en, opening: "Bonjour {name}" } },
      },
    },
  },
});

const fields = {
  email: field.text({ format: "email" }),
  student: field.text(),
  seats: field.number(),
};
defineSite({
  ...school,
  data: { bookings: form({ fields, reply: "confirmation" }) },
  email: { from, messages: { confirmation } },
});
defineSite({
  ...school,
  // @ts-expect-error The automatic reply has to name a message in this site.
  data: { bookings: form({ fields, reply: "missing" }) },
  email: { from, messages: { confirmation } },
});

const receipt = {
  ...confirmation,
  example: { ...confirmation.example, amount: "AUD 120" },
  defaults: { en: { ...en, facts: { seats: "Seats", amount: "Paid" } } },
  layout: ["heading", { table: ["seats"], total: "amount" }, "opening"],
} as const;
const classes = defineSite({ ...school, email: { from, messages: { receipt } } });
await classes.system.email.send({
  ...request,
  message: "receipt",
  values: { ...values, amount: "AUD 60" },
});
// @ts-expect-error The protected total is required on every receipt.
await classes.system.email.send({ ...request, message: "receipt" });

const typo = {
  ...receipt,
  layout: ["heading", "opening", { table: ["seats"], total: "ammount" }],
} as const;
// @ts-expect-error The total must name a translated fact.
defineSite({ ...school, email: { from, messages: { typo } } });
const greeting = {
  ...confirmation,
  layout: ["heading", "opening", { facts: ["student", "seats"] }],
} as const;
// @ts-expect-error A substitution without a fact label cannot appear as a row.
defineSite({ ...school, email: { from, messages: { greeting } } });
defineSite({
  ...school,
  // @ts-expect-error A visitor cannot supply a trusted total.
  data: { bookings: form({ fields: { ...fields, amount: field.text() }, reply: "receipt" }) },
  email: { from, messages: { receipt } },
});
