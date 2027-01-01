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
// @ts-expect-error The confirmation requires a seat count.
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

const linked = {
  ...confirmation,
  action: { labels: { en: "View booking" }, exampleUrl: "https://school.example/sample" },
  layout: ["heading", "opening", "button", { facts: ["seats"] }],
} as const;
const bookings = defineSite({ ...school, email: { from, messages: { confirmation, linked } } });
const actionUrl = "https://school.example/bookings/91";
await bookings.system.email.send({ ...request, message: "linked", actionUrl });
// @ts-expect-error The sample cannot stand in for the recipient's destination.
await bookings.system.email.send({ ...request, message: "linked" });
const unexpected = { ...request, actionUrl };
// @ts-expect-error A message without an action cannot take a destination.
await bookings.system.email.send(unexpected);
defineSite({
  ...school,
  // @ts-expect-error A form cannot supply a booking destination.
  data: { bookings: form({ fields, reply: "linked" }) },
  email: { from, messages: { linked } },
});

const untranslated = { ...linked, defaults: { en, fr: en } };
// @ts-expect-error The French translation needs a button label.
defineSite({ ...school, email: { from, messages: { untranslated } } });
const repeated = { ...linked, layout: [...linked.layout, "button"] } as const;
// @ts-expect-error The action appears only once.
defineSite({ ...school, email: { from, messages: { repeated } } });
const missing = { ...confirmation, action: linked.action };
// @ts-expect-error The layout must place the button.
defineSite({ ...school, email: { from, messages: { missing } } });
const orphan = { ...confirmation, layout: linked.layout };
// @ts-expect-error A button needs an action.
defineSite({ ...school, email: { from, messages: { orphan } } });
const placeholder = {
  ...linked,
  action: { ...linked.action, labels: { en: "{student}" } },
} as const;
// @ts-expect-error A staff token cannot stand in for the button label.
defineSite({ ...school, email: { from, messages: { placeholder } } });
const blank = { ...linked, action: { ...linked.action, labels: { en: "   " } } } as const;
// @ts-expect-error A blank label would hide the button.
defineSite({ ...school, email: { from, messages: { blank } } });

const flexible = { ...receipt, optional: ["seats"] } as const;
const events = defineSite({ ...school, email: { from, messages: { flexible } } });
const paid = {
  ...request,
  message: "flexible",
  values: { student: "Sam", amount: "AUD 60" },
} as const;
await events.system.email.send(paid);
await events.system.email.send({ ...paid, values: { ...paid.values, seats: 2 } });
// @ts-expect-error Optional seats still have to be a number.
await events.system.email.send({ ...paid, values: { ...paid.values, seats: "two" } });
// @ts-expect-error Omitting the seats does not make the total optional.
await events.system.email.send({ ...paid, values: { student: "Sam" } });

const total = { ...receipt, optional: ["amount"] } as const;
// @ts-expect-error A total must always be present.
defineSite({ ...school, email: { from, messages: { total } } });
const duplicate = { ...receipt, optional: ["seats", "seats"] } as const;
// @ts-expect-error List each optional row once.
defineSite({ ...school, email: { from, messages: { duplicate } } });
const unlabelled = { ...receipt, optional: ["student"] } as const;
// @ts-expect-error A value without a row is never optional.
defineSite({ ...school, email: { from, messages: { unlabelled } } });
const simple = { ...confirmation, optional: ["seats"] } as const;
defineSite({ ...school, email: { from, messages: { simple } } });
const prose = {
  ...simple,
  defaults: { en, fr: { ...en, subject: "{seats} places" } },
} as const;
// @ts-expect-error A translation cannot depend on an optional row.
defineSite({ ...school, email: { from, messages: { prose } } });
