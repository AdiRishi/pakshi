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
